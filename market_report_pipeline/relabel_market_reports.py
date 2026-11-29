"""Re-label published market reports with the version-2 market state and leader rule.

Only `summary.state`, the leader fields and the index's state/risk change. Report dates, keys,
market dates, prices and every other field stay as published. The original values are kept in
`stateRevision` so the change is auditable. Run with --dry-run first; it writes a comparison.
"""

from __future__ import annotations

import argparse
import json
import re
from pathlib import Path
from typing import Any, Callable

import pandas as pd

from .io_utils import write_json
from .market_state import (
    CLASSIFICATION_VERSION,
    NO_LEADER,
    NO_LEADER_PHASE,
    MarketFeatures,
    classify_risk,
    classify_state,
    interpretation,
    leader_qualifies,
)
from .report_store import ReportStore

REPORT_KEY = re.compile(r"market-reports/(\d{4}-\d{2}-\d{2})\.json")
HISTORY_START = pd.Timestamp("2024-01-01")
WINDOW_52W = 252

History = pd.Series  # closes indexed by market date


def drawdown_at(history: History, market_date: str) -> float:
    closes = history.loc[: pd.Timestamp(market_date)].dropna().tail(WINDOW_52W)
    if closes.empty:
        return float("nan")
    return float(closes.iloc[-1] / closes.max() - 1)


def _index_row(bundle: dict[str, Any], name: str) -> dict[str, Any]:
    return next((row for row in bundle.get("indices", []) if row.get("name") == name), {})


def _number(row: dict[str, Any], key: str) -> float:
    value = row.get(key)
    return float(value) if isinstance(value, (int, float)) else float("nan")


def relabel_state(bundle: dict[str, Any], sp500: History, ndx: History) -> dict[str, Any]:
    state = dict(bundle["summary"]["state"])
    spx = _index_row(bundle, "S&P 500")
    features = MarketFeatures(
        sp500_drawdown_52w=drawdown_at(sp500, bundle["marketDate"]),
        ndx_drawdown_52w=drawdown_at(ndx, bundle["marketDate"]),
        sp500_ma50_gap=_number(spx, "ma50_gap"),
        sp500_ma200_gap=_number(spx, "ma200_gap"),
        sp500_return_20d=_number(state, "sp500_return_20d"),
        breadth_above_ma50=_number(state, "breadth_above_ma50"),
        cap_vs_equal_weight_20d_gap=_number(state, "cap_vs_equal_weight_20d_gap"),
        vix=_number(state, "vix"),
    )
    label = classify_state(features)
    return {
        **state,
        "state": label,
        "risk_level": classify_risk(features),
        "classification_version": CLASSIFICATION_VERSION,
        "sp500_ma50_gap": features.sp500_ma50_gap,
        "sp500_drawdown_52w": features.sp500_drawdown_52w,
        "ndx_drawdown_52w": features.ndx_drawdown_52w,
        "interpretation": interpretation(label, features),
    }


def _clear_leader(row: dict[str, Any] | None, qualified: set[str]) -> dict[str, Any] | None:
    if not row or row.get("leader") in qualified or row.get("leader") == NO_LEADER:
        return row
    return {**row, "leader": NO_LEADER, "leader_phase": NO_LEADER_PHASE}


def relabel_bundle(bundle: dict[str, Any], sp500: History, ndx: History) -> dict[str, Any]:
    """Return a new bundle; the input is not changed. Already-relabelled bundles are returned as is."""
    original = bundle["summary"]["state"]
    if original.get("classification_version") == CLASSIFICATION_VERSION:
        return bundle
    leaders = [row for row in bundle.get("leaders", []) if leader_qualifies(row.get("return_20d"), str(row.get("chart_phase")))]
    qualified = {str(row.get("company_ticker")) for row in leaders}
    summary = bundle["summary"]
    return {
        **bundle,
        "summary": {
            **summary,
            "state": relabel_state(bundle, sp500, ndx),
            "topSector": _clear_leader(summary.get("topSector"), qualified),
            "weakestSector": _clear_leader(summary.get("weakestSector"), qualified),
            "topTheme": _clear_leader(summary.get("topTheme"), qualified),
        },
        "sectors": [_clear_leader(row, qualified) for row in bundle.get("sectors", [])],
        "themes": [_clear_leader(row, qualified) for row in bundle.get("themes", [])],
        "leaders": leaders,
        "stateRevision": {
            "version": CLASSIFICATION_VERSION,
            "previousState": original.get("state"),
            "previousRiskLevel": original.get("risk_level"),
            "removedLeaders": len(bundle.get("leaders", [])) - len(leaders),
        },
    }


def relabel_index(index: dict[str, Any], bundles: dict[str, dict[str, Any]]) -> dict[str, Any]:
    reports = []
    for entry in index.get("reports", []):
        bundle = bundles.get(entry.get("displayDate"))
        if bundle:
            state = bundle["summary"]["state"]
            entry = {**entry, "state": state.get("state"), "riskLevel": state.get("risk_level")}
        reports.append(entry)
    return {**index, "reports": reports}


def _closes(download: Callable[..., pd.DataFrame], symbol: str, end: pd.Timestamp) -> History:
    frame = download(symbol, HISTORY_START, end + pd.Timedelta(days=1))
    return frame.set_index(pd.to_datetime(frame["date"]))["close"].sort_index()


def run(store: ReportStore, output: Path, *, dry_run: bool, download: Callable[..., pd.DataFrame]) -> dict[str, Any]:
    index = store.load("market-reports/index.json")
    if not index:
        raise RuntimeError("Market report index is missing")
    days = [entry["displayDate"] for entry in index.get("reports", [])]
    originals = {day: store.load(f"market-reports/{day}.json") for day in days}
    missing = [day for day, bundle in originals.items() if not bundle]
    if missing:
        raise RuntimeError(f"Indexed reports are missing: {missing}")
    latest = max(pd.Timestamp(bundle["marketDate"]) for bundle in originals.values())
    sp500, ndx = _closes(download, "^GSPC", latest), _closes(download, "^NDX", latest)
    relabelled = {day: relabel_bundle(bundle, sp500, ndx) for day, bundle in originals.items()}
    changes = [
        {
            "displayDate": day,
            "marketDate": bundle["marketDate"],
            "before": f"{originals[day]['summary']['state'].get('state')} / {originals[day]['summary']['state'].get('risk_level')}",
            "after": f"{bundle['summary']['state']['state']} / {bundle['summary']['state']['risk_level']}",
            "drawdown": bundle["summary"]["state"].get("sp500_drawdown_52w"),
            "removedLeaders": bundle.get("stateRevision", {}).get("removedLeaders", 0),
        }
        for day, bundle in sorted(relabelled.items())
    ]
    write_json({"dryRun": dry_run, "reports": len(changes), "changes": changes}, output / "relabel_summary.json")
    if dry_run:
        return {"dryRun": True, "reports": len(changes)}
    updated = [day for day in days if relabelled[day] is not originals[day]]
    for day in updated:
        store.stage(f"market-reports/{day}.json", relabelled[day])
    store.stage("market-reports/index.json", relabel_index(index, relabelled))
    manifest = store.commit(details={"relabel": CLASSIFICATION_VERSION})
    return {"dryRun": False, "reports": len(updated), "releaseId": manifest["releaseId"]}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--output", type=Path, default=Path("action-output/relabel"))
    args = parser.parse_args()
    from .support import _download_yahoo_frame

    def download(symbol: str, start: pd.Timestamp, end: pd.Timestamp) -> pd.DataFrame:
        return _download_yahoo_frame(symbol, start, end, timeout=20, max_retries=4)

    args.output.mkdir(parents=True, exist_ok=True)
    result = run(ReportStore.from_environment("morning"), args.output, dry_run=args.dry_run, download=download)
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()

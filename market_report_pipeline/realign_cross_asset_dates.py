"""Align WTI and gold in published market reports with each report's US market date.

Early reports (2026-08-17 to 2026-09-01) took the latest Yahoo futures bar, which for CL=F and
GC=F could already be the next session's, still-forming bar (dated after the report's market
date, e.g. 08-27 for a report on the 08-26 session). This recomputes those rows from the last
completed bar on or before the market date with the same instrument_snapshot the report used,
then rebuilds the 유가 transmission row that reads the oil move.

Nothing else changes: display dates, market dates, keys, other rows and the index stay as
published, and rows already on or before the market date are left exactly as they are. The
previous values are kept in `crossAssetRevision`. Run with --dry-run first; it writes a
before/after comparison.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any, Callable, Iterable

import pandas as pd

from .io_utils import write_json
from .report_store import ReportStore
from .split_gap import fetch_yahoo_window
from .us_market_html_report import build_transmission_signals
from .us_market_report import instrument_snapshot

SOURCE = "Yahoo Finance daily futures bars on or before the market date"
ASSETS = {"WTI Crude Oil": "CL=F", "Gold": "GC=F"}
OIL_DRIVER = "유가"
HISTORY_DAYS = 460  # enough completed bars for the 200-day line and the 52-week range
KEPT = ("name", "ticker", "category")

Fetch = Callable[[str, pd.Timestamp, pd.Timestamp], pd.DataFrame]


def _date(value: Any) -> str:
    return pd.Timestamp(value).strftime("%Y-%m-%d") if value not in (None, "") and pd.notna(value) else ""


def _jsonable(value: Any) -> Any:
    if isinstance(value, pd.Timestamp):
        return value.strftime("%Y-%m-%d")
    if hasattr(value, "item"):
        value = value.item()
    if isinstance(value, float) and pd.isna(value):
        return None
    return value


def ahead_rows(bundle: dict[str, Any]) -> list[str]:
    """WTI/gold rows dated after the report's market date."""
    return [row["name"] for row in bundle.get("risks", [])
            if row.get("name") in ASSETS and _date(row.get("date")) > bundle["marketDate"]]


def realign_bundle(bundle: dict[str, Any], histories: dict[str, pd.DataFrame]) -> dict[str, Any]:
    """A new bundle with WTI/gold from the market date; the input is not changed. Re-runs return it as is."""
    names = ahead_rows(bundle)
    if "crossAssetRevision" in bundle or not names:
        return bundle
    market_date = pd.Timestamp(bundle["marketDate"])
    previous: dict[str, dict[str, Any]] = {}
    risks = []
    for row in bundle["risks"]:
        if row.get("name") not in names:
            risks.append(row)
            continue
        ticker = ASSETS[row["name"]]
        history = histories[ticker]
        completed = history.loc[history["date"].le(market_date)].assign(ticker=ticker)
        if completed.empty or _date(completed["date"].max()) != bundle["marketDate"]:
            raise ValueError(f"{bundle['displayDate']}: no {ticker} bar for {bundle['marketDate']}")
        snapshot = instrument_snapshot(completed, ticker, row["name"])
        previous[row["name"]] = {key: row.get(key) for key in ("date", "close", "return_1d", "chart_phase")}
        risks.append({**row, **{key: _jsonable(snapshot[key]) for key in row if key in snapshot and key not in KEPT}})
    transmissions = build_transmission_signals(
        pd.DataFrame(bundle.get("macro", [])), pd.DataFrame(risks), pd.DataFrame(bundle.get("sectors", [])),
        pd.DataFrame(bundle.get("indices", [])), bundle["summary"]["state"], market_date,
    )
    oil = {key: _jsonable(value) for key, value in transmissions.loc[transmissions["driver"].eq(OIL_DRIVER)].iloc[0].to_dict().items()}
    return {
        **bundle,
        "risks": risks,
        "transmissions": [oil if row.get("driver") == OIL_DRIVER else row for row in bundle.get("transmissions", [])],
        "crossAssetRevision": {"source": SOURCE, "previous": previous},
    }


def _summary(bundle: dict[str, Any]) -> dict[str, str]:
    rows = {row["name"]: row for row in bundle.get("risks", []) if row.get("name") in ASSETS}
    oil = next((row for row in bundle.get("transmissions", []) if row.get("driver") == OIL_DRIVER), {})
    text = {name: f"{_date(row.get('date'))} {row.get('close'):.2f} ({(row.get('return_1d') or 0) * 100:+.2f}%)" for name, row in rows.items()}
    return {**text, OIL_DRIVER: f"{oil.get('change', '')} / {oil.get('confirmation', '')}"}


def fetch_histories(start: pd.Timestamp, end: pd.Timestamp, fetch: Fetch) -> dict[str, pd.DataFrame]:
    frames = {}
    for ticker in ASSETS.values():
        frame = fetch(ticker, start, end)
        frame["date"] = pd.to_datetime(frame["date"]).dt.normalize()
        frames[ticker] = frame.sort_values("date").drop_duplicates("date", keep="last").reset_index(drop=True)
    return frames


def run(store: Any, output: Path, *, dry_run: bool, fetch: Fetch) -> dict[str, Any]:
    index = store.load("market-reports/index.json")
    if not index:
        raise RuntimeError("Market report index is missing")
    days = [entry["displayDate"] for entry in index.get("reports", [])]
    originals = {day: store.load(f"market-reports/{day}.json") for day in days}
    missing = [day for day, bundle in originals.items() if not bundle]
    if missing:
        raise RuntimeError(f"Indexed reports are missing: {missing}")
    targets = [day for day in days if ahead_rows(originals[day]) and "crossAssetRevision" not in originals[day]]
    histories: dict[str, pd.DataFrame] = {}
    if targets:
        dates = [pd.Timestamp(originals[day]["marketDate"]) for day in targets]
        histories = fetch_histories(min(dates) - pd.Timedelta(days=HISTORY_DAYS), max(dates), fetch)
    realigned = {day: realign_bundle(originals[day], histories) for day in targets}
    changes = [{"displayDate": day, "marketDate": originals[day]["marketDate"], "before": _summary(originals[day]), "after": _summary(realigned[day])}
               for day in sorted(realigned)]
    write_json({"dryRun": dry_run, "reports": len(days), "updated": len(realigned), "changes": changes}, output / "realign_cross_assets_summary.json")
    if dry_run or not realigned:
        return {"dryRun": dry_run, "reports": len(days), "updated": len(realigned)}
    for day, bundle in realigned.items():
        store.stage(f"market-reports/{day}.json", bundle)
    manifest = store.commit(details={"crossAssetRealign": SOURCE})
    return {"dryRun": False, "reports": len(days), "updated": len(realigned), "releaseId": manifest["releaseId"]}


def main(argv: Iterable[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--output", type=Path, default=Path("action-output/realign-cross-assets"))
    args = parser.parse_args(list(argv) if argv is not None else None)
    args.output.mkdir(parents=True, exist_ok=True)
    result = run(ReportStore.from_environment("morning"), args.output, dry_run=args.dry_run,
                 fetch=lambda ticker, start, end: fetch_yahoo_window(ticker, start, end, timeout=30))
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()

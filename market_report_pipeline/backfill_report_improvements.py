"""Add the 2026-12 report improvements to published market reports that predate them.

For each report without them, from what the report itself published:
- B-6 ``leader_strength`` of each sector and theme leader, from its published ``leader_phase``;
- B-2 ``basket_reliability`` of each theme, from its published ``members_available``;
- B-7 direction-only ``chart_phase`` for bonds, the dollar, oil, gold and VIX, from the published
  50/200-day gaps;
- ``tradeLevels`` (entry and stop levels) from the prices the report was built with
  (``report-inputs/morning/<day>/input_prices.parquet``) up to its market date, for its own
  leaders, theme ETFs and sector ETFs. Levels are added only when the chart phase recomputed from
  those prices matches every published leader's phase; otherwise the report gets none.

Nothing else changes: dates, keys, prices, ranks, news and the index stay as published. What was
replaced is kept in ``improvementRevision``. Run with --dry-run first; it writes a comparison.
"""

from __future__ import annotations

import argparse
import io
import json
from pathlib import Path
from typing import Any, Iterable

import pandas as pd
import yaml

from .io_utils import write_json
from .market_state import NO_LEADER, cross_asset_trend, leader_strength, theme_basket_reliability
from .report_store import ReportStore
from .trade_levels import build_trade_levels
from .us_market_report import _chart_phase

CONFIG = Path(__file__).resolve().parents[1] / "config/market-report.yaml"


def _clean(value: Any) -> Any:
    if isinstance(value, pd.Timestamp):
        return value.strftime("%Y-%m-%d")
    if hasattr(value, "item"):
        value = value.item()
    return None if isinstance(value, float) and pd.isna(value) else value


def _strength(row: dict[str, Any]) -> str:
    return leader_strength(str(row.get("leader_phase"))) if row.get("leader") not in (None, "", NO_LEADER) else ""


def label_rows(bundle: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
    """B-6, B-2 and B-7 fields; returns the changed sections and what they replaced."""
    changed: dict[str, Any] = {}
    previous: dict[str, Any] = {}
    sectors = bundle.get("sectors", [])
    if sectors and any("leader_strength" not in row for row in sectors):
        changed["sectors"] = [{**row, "leader_strength": row.get("leader_strength", _strength(row))} for row in sectors]
    themes = bundle.get("themes", [])
    if themes and any("leader_strength" not in row or "basket_reliability" not in row for row in themes):
        changed["themes"] = [{
            **row,
            "leader_strength": row.get("leader_strength", _strength(row)),
            "basket_reliability": row.get("basket_reliability", theme_basket_reliability(int(row.get("members_available") or 0))),
        } for row in themes]
    risks = bundle.get("risks", [])
    directions = [cross_asset_trend(row.get("ticker"), row.get("ma50_gap"), row.get("ma200_gap")) for row in risks]
    if any(row.get("chart_phase") != direction for row, direction in zip(risks, directions)):
        changed["risks"] = [{**row, "chart_phase": direction} for row, direction in zip(risks, directions)]
        previous["riskPhases"] = {row.get("name"): row.get("chart_phase") for row in risks}
    return changed, previous


def trade_levels(bundle: dict[str, Any], prices: pd.DataFrame, sector_proxies: dict[str, str]) -> tuple[list[dict[str, Any]], list[str]]:
    """Levels from the report's own prices, and the leaders whose recomputed phase differs."""
    prices = prices.assign(date=pd.to_datetime(prices["date"]).dt.normalize())
    prices = prices.loc[prices["date"].le(pd.Timestamp(bundle["marketDate"]))]
    leaders = pd.DataFrame(bundle.get("leaders", []))
    config = {"themes": {row["theme"]: {"proxy": row["proxy"]} for row in bundle.get("themes", []) if row.get("proxy")},
              "sector_proxies": sector_proxies}
    levels = build_trade_levels(prices, leaders, config, _chart_phase)
    phases = dict(zip(levels["ticker"], levels["chart_phase"]))
    mismatched = [f"{row['ticker']}: {row.get('chart_phase')} ≠ {phases.get(row['ticker'])}"
                  for row in bundle.get("leaders", []) if phases.get(str(row["ticker"])) != row.get("chart_phase")]
    return [{key: _clean(value) for key, value in row.items()} for row in levels.to_dict("records")], mismatched


def improve_bundle(bundle: dict[str, Any], prices: pd.DataFrame | None, sector_proxies: dict[str, str]) -> tuple[dict[str, Any], dict[str, Any]]:
    """(new bundle, notes); the input is not changed and a re-run returns it as is."""
    if "improvementRevision" in bundle:
        return bundle, {"skipped": "already improved"}
    changed, previous = label_rows(bundle)
    notes: dict[str, Any] = {"labels": sorted(changed)}
    if not bundle.get("tradeLevels"):
        if prices is None:
            notes["tradeLevels"] = "no stored input prices"
        else:
            levels, mismatched = trade_levels(bundle, prices, sector_proxies)
            if mismatched:
                notes["tradeLevels"] = "phase mismatch: " + "; ".join(mismatched[:5])
            else:
                changed["tradeLevels"] = levels
                notes["tradeLevels"] = f"{len(levels)} rows"
    if not changed:
        return bundle, notes
    return {**bundle, **changed, "improvementRevision": {"added": sorted(changed), **previous}}, notes


def run(store: Any, output: Path, *, dry_run: bool) -> dict[str, Any]:
    index = store.load("market-reports/index.json")
    if not index:
        raise RuntimeError("Market report index is missing")
    sector_proxies = dict(yaml.safe_load(CONFIG.read_text(encoding="utf-8"))["sector_proxies"])
    days = [entry["displayDate"] for entry in index.get("reports", [])]
    changes, improved = [], {}
    for day in days:
        bundle = store.load(f"market-reports/{day}.json")
        if not bundle:
            raise RuntimeError(f"Indexed report is missing: {day}")
        raw = None if bundle.get("tradeLevels") or "improvementRevision" in bundle else store.read(f"report-inputs/morning/{day}/input_prices.parquet")
        prices = pd.read_parquet(io.BytesIO(raw)) if raw else None
        result, notes = improve_bundle(bundle, prices, sector_proxies)
        if result is not bundle:
            improved[day] = result
        changes.append({"displayDate": day, "changed": result is not bundle, **notes})
    write_json({"dryRun": dry_run, "reports": len(days), "updated": len(improved), "changes": changes}, output / "improvements_summary.json")
    if dry_run or not improved:
        return {"dryRun": dry_run, "reports": len(days), "updated": len(improved)}
    for day, bundle in improved.items():
        store.stage(f"market-reports/{day}.json", bundle)
    manifest = store.commit(details={"improvementBackfill": "B-2, B-6, B-7 labels and trade levels"})
    return {"dryRun": False, "reports": len(days), "updated": len(improved), "releaseId": manifest["releaseId"]}


def main(argv: Iterable[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--output", type=Path, default=Path("action-output/improvements"))
    args = parser.parse_args(list(argv) if argv is not None else None)
    args.output.mkdir(parents=True, exist_ok=True)
    print(json.dumps(run(ReportStore.from_environment("morning"), args.output, dry_run=args.dry_run), ensure_ascii=False))


if __name__ == "__main__":
    main()

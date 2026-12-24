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

With --keep-published-phases, reports that got no levels because of a phase mismatch (the chart
phase rule changed after they were published) get them anyway: every leader and theme ETF level
carries the phase the report published, so a report never shows two phases for one ticker. Sector
ETFs, which had no published phase, keep the recomputed one. The kept phases are recorded.

With --fill-trade-dates, reports published before ``tradeDate`` existed get it from the same
rule the publisher uses (report_time.next_execution_date of the Korean report date); no other
date is computed or changed.

With --add-candles, reports with trade levels but no ``tradeCandles`` get the last 60 daily bars of
those tickers from the same stored prices, cut at the report's market date.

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
from .report_time import next_execution_date
from .trade_levels import build_trade_candles, build_trade_levels, candles_by_ticker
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


def levels_with_published_phases(bundle: dict[str, Any], prices: pd.DataFrame, sector_proxies: dict[str, str]) -> tuple[dict[str, Any], dict[str, Any]]:
    """Trade levels for a report whose recomputed phases differ, labelled with its published phases."""
    if bundle.get("tradeLevels"):
        return bundle, {"tradeLevels": "already present"}
    levels, _ = trade_levels(bundle, prices, sector_proxies)
    published = {str(row["ticker"]): row.get("chart_phase") for row in bundle.get("leaders", [])}
    published.update({str(row["proxy"]): row.get("proxy_phase") for row in bundle.get("themes", []) if row.get("proxy")})
    kept = []
    for row in levels:
        phase = published.get(row["ticker"])
        if phase and phase != row["chart_phase"]:
            kept.append({"ticker": row["ticker"], "published": phase, "recomputed": row["chart_phase"]})
            row["chart_phase"] = phase
    revision = bundle.get("improvementRevision") or {"added": []}
    return {
        **bundle,
        "tradeLevels": levels,
        "improvementRevision": {**revision, "added": sorted({*revision.get("added", []), "tradeLevels"}), "publishedPhasesKept": kept},
    }, {"tradeLevels": f"{len(levels)} rows, {len(kept)} published phases kept"}


def with_trade_date(bundle: dict[str, Any]) -> dict[str, Any]:
    """The publisher's tradeDate for a report that predates it; others are returned as they are."""
    if bundle.get("tradeDate"):
        return bundle
    revision = bundle.get("improvementRevision") or {"added": []}
    return {
        **bundle,
        "tradeDate": next_execution_date(bundle["displayDate"]).strftime("%Y-%m-%d"),
        "improvementRevision": {**revision, "added": sorted({*revision.get("added", []), "tradeDate"})},
    }


def with_trade_candles(bundle: dict[str, Any], prices: pd.DataFrame | None) -> tuple[dict[str, Any], str]:
    """Daily bars of the report's trade-level tickers from its own prices up to its market date."""
    if bundle.get("tradeCandles"):
        return bundle, "already present"
    tickers = [str(row["ticker"]) for row in bundle.get("tradeLevels") or []]
    if not tickers:
        return bundle, "no trade levels"
    if prices is None:
        return bundle, "no stored input prices"
    prices = prices.assign(date=pd.to_datetime(prices["date"]).dt.normalize())
    prices = prices.loc[prices["date"].le(pd.Timestamp(bundle["marketDate"]))]
    candles = candles_by_ticker(build_trade_candles(prices, tickers).to_dict("records"))
    if not candles:
        return bundle, "no bars"
    revision = bundle.get("improvementRevision") or {"added": []}
    return {
        **bundle,
        "tradeCandles": candles,
        "improvementRevision": {**revision, "added": sorted({*revision.get("added", []), "tradeCandles"})},
    }, f"{len(candles)} tickers"


def with_phase(bundle: dict[str, Any], phase_from: str | None, prices: pd.DataFrame | None = None,
               make: Any = None) -> tuple[dict[str, Any], str | None]:
    """``bundle`` with the four-phase ``marketPhase`` (phase_backfill, the same function the swing account
    uses for a report without one) when its Korean report date is ``phase_from`` or later and it has none, or
    one of an older PHASE_VERSION (replaced by the current rules' phase of the same market date).
    The phase is the one of the report's own market date, from its stored input prices when there are
    any; no date is converted."""

    if not phase_from or bundle.get("displayDate", "") < phase_from:
        return bundle, None
    from . import market_phase as mp

    if (bundle.get("marketPhase") or {}).get("version", 0) >= mp.PHASE_VERSION:
        return bundle, "already present"
    if make is None:
        from .phase_backfill import with_market_phase as make
    result = make(bundle, prices)
    if not result.get("marketPhase"):
        return bundle, "prices not complete"
    revision = bundle.get("improvementRevision", {})
    return {**result, "improvementRevision": {**revision, "added": sorted({*revision.get("added", []), "marketPhase"})}}, result["marketPhase"]["phase"]


def run(store: Any, output: Path, *, dry_run: bool, keep_published_phases: bool = False, fill_trade_dates: bool = False,
        add_candles: bool = False, phase_from: str | None = None) -> dict[str, Any]:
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
        wanted = not bundle.get("tradeLevels") and (keep_published_phases or "improvementRevision" not in bundle)
        wants_candles = add_candles and not bundle.get("tradeCandles")
        wants_phase = bool(phase_from) and day >= phase_from and not bundle.get("marketPhase")
        raw = store.read(f"report-inputs/morning/{day}/input_prices.parquet") if wanted or wants_candles or wants_phase else None
        prices = pd.read_parquet(io.BytesIO(raw)) if raw else None
        if keep_published_phases:
            result, notes = levels_with_published_phases(bundle, prices, sector_proxies) if prices is not None else (bundle, {"tradeLevels": "no stored input prices" if wanted else "already present"})
        else:
            result, notes = improve_bundle(bundle, prices, sector_proxies)
        if fill_trade_dates:
            dated = with_trade_date(result)
            if dated is not result:
                notes = {**notes, "tradeDate": dated["tradeDate"]}
            result = dated
        if add_candles:
            result, note = with_trade_candles(result, prices)
            notes = {**notes, "tradeCandles": note}
        result, note = with_phase(result, phase_from, prices)
        if note is not None:
            notes = {**notes, "marketPhase": note}
        if result is not bundle:
            improved[day] = result
        changes.append({"displayDate": day, "changed": result is not bundle, **notes})
    write_json({"dryRun": dry_run, "reports": len(days), "updated": len(improved), "changes": changes}, output / "improvements_summary.json")
    if dry_run or not improved:
        return {"dryRun": dry_run, "reports": len(days), "updated": len(improved)}
    for day, bundle in improved.items():
        store.stage(f"market-reports/{day}.json", bundle)
    what = "B-2, B-6, B-7 labels and trade levels" + (f"; marketPhase from {phase_from}" if phase_from else "")
    manifest = store.commit(details={"improvementBackfill": what})
    return {"dryRun": False, "reports": len(days), "updated": len(improved), "releaseId": manifest["releaseId"]}


def main(argv: Iterable[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--keep-published-phases", action="store_true")
    parser.add_argument("--fill-trade-dates", action="store_true")
    parser.add_argument("--add-candles", action="store_true")
    parser.add_argument("--market-phase-from", default="", help="Add marketPhase to reports of this Korean report date (YYYY-MM-DD) or later")
    parser.add_argument("--output", type=Path, default=Path("action-output/improvements"))
    args = parser.parse_args(list(argv) if argv is not None else None)
    args.output.mkdir(parents=True, exist_ok=True)
    print(json.dumps(run(ReportStore.from_environment("morning"), args.output, dry_run=args.dry_run, keep_published_phases=args.keep_published_phases,
                                fill_trade_dates=args.fill_trade_dates, add_candles=args.add_candles,
                                phase_from=args.market_phase_from or None), ensure_ascii=False))


if __name__ == "__main__":
    main()

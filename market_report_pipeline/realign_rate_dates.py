"""Align the Treasury yields of published market reports with each report's US market date.

Reports built before 2026-11-30 took DGS10/DGS2 from FRED, which publishes one to two business
days late, so a report described the session's stocks next to an older yield. This replaces the
10-year and 2-year rows with the U.S. Treasury's daily par yields for the report's market date
(or the latest Treasury day on or before it, e.g. when only the bond market was closed), then
rebuilds the rows derived from them: the 10-2 spread, the 금리·유동성 macro axis and the 장기금리
transmission row.

Nothing else changes: display dates, market dates, keys, prices, the index and every other row
stay as published. Observation dates are the Treasury's own dates, never shifted. The previous
values are kept in `rateRevision`. Run with --dry-run first; it writes a before/after comparison.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any, Callable, Iterable

import numpy as np
import pandas as pd

from .io_utils import write_json
from .report_store import ReportStore
from .same_day_inputs import TREASURY_COLUMNS, fetch_treasury_history
from .us_market_html_report import build_macro_axes, build_transmission_signals

SOURCE = "U.S. Treasury daily par yield curve"
RATE_SERIES = tuple(TREASURY_COLUMNS.values())  # ("DGS10", "DGS2")
SPREAD = "DGS10-DGS2"
RATE_AXIS = "금리·유동성"
RATE_DRIVER = "장기금리"


def _date(value: Any) -> str:
    return pd.Timestamp(value).strftime("%Y-%m-%d") if value not in (None, "") and pd.notna(value) else ""


def _treasury_point(treasury: pd.DataFrame, series: str, market_date: str) -> dict[str, Any] | None:
    rows = treasury.loc[treasury["date"].le(pd.Timestamp(market_date)), ["date", series]].dropna()
    if rows.empty:
        return None
    latest = float(rows.iloc[-1][series])
    previous = float(rows.iloc[-2][series]) if len(rows) >= 2 else np.nan
    return {
        "value": latest,
        "change": round(latest - previous, 6) if np.isfinite(previous) else None,
        "observation_date": _date(rows.iloc[-1]["date"]),
    }


def _replace_rows(rows: list[dict[str, Any]], key: str, replacements: dict[str, dict[str, Any]]) -> list[dict[str, Any]]:
    return [{**row, **replacements[row.get(key)]} if row.get(key) in replacements else row for row in rows]


def _jsonable(row: dict[str, Any]) -> dict[str, Any]:
    return {key: (value.item() if hasattr(value, "item") else value) for key, value in row.items()}


def _yield_updates(bundle: dict[str, Any], treasury: pd.DataFrame) -> dict[str, dict[str, Any]]:
    current = {row.get("series"): row for row in bundle.get("macro", [])}
    # Reports whose yields were already from their market date are left exactly as published, so
    # this only fixes the date mismatch and never re-judges them under later rules.
    if all(_date(current.get(series, {}).get("observation_date")) == bundle["marketDate"] for series in RATE_SERIES):
        return {}
    updates: dict[str, dict[str, Any]] = {}
    for series in RATE_SERIES:
        point = _treasury_point(treasury, series, bundle["marketDate"])
        stored = current.get(series)
        # Never move a series backwards: keep the stored row if Treasury has nothing newer.
        if point is None or stored is None or point["observation_date"] < _date(stored.get("observation_date")):
            continue
        updates[series] = point
    if not updates or SPREAD not in current:
        return updates
    rates = {series: {**current.get(series, {}), **updates.get(series, {})} for series in RATE_SERIES}
    if all(isinstance(rates[series].get("value"), (int, float)) for series in RATE_SERIES):
        updates[SPREAD] = {
            "value": round(float(rates["DGS10"]["value"]) - float(rates["DGS2"]["value"]), 6),
            "change": None,
            "observation_date": min(_date(rates[series]["observation_date"]) for series in RATE_SERIES),
        }
    return updates


def realign_bundle(bundle: dict[str, Any], treasury: pd.DataFrame) -> dict[str, Any]:
    """Return a new bundle with same-session yields; the input is not changed. Re-runs return it as is."""
    if "rateRevision" in bundle:
        return bundle
    updates = _yield_updates(bundle, treasury)
    if not updates:
        return bundle
    market_date = bundle["marketDate"]
    current = {row.get("series"): row for row in bundle.get("macro", [])}
    new_macro = _replace_rows(bundle.get("macro", []), "series", updates)
    macro_frame = pd.DataFrame(new_macro)
    risks = pd.DataFrame(bundle.get("risks", []))
    state = bundle["summary"]["state"]
    axis = build_macro_axes(macro_frame, risks, state)
    transmissions = build_transmission_signals(
        macro_frame,
        risks,
        pd.DataFrame(bundle.get("sectors", [])),
        pd.DataFrame(bundle.get("indices", [])),
        state,
        pd.Timestamp(market_date),
    )
    axis_row = _jsonable(axis.loc[axis["axis"].eq(RATE_AXIS)].iloc[0].to_dict())
    rate_row = _jsonable(transmissions.loc[transmissions["driver"].eq(RATE_DRIVER)].iloc[0].to_dict())
    return {
        **bundle,
        "macro": new_macro,
        "macroAxes": _replace_rows(bundle.get("macroAxes", []), "axis", {RATE_AXIS: axis_row}),
        "transmissions": _replace_rows(bundle.get("transmissions", []), "driver", {RATE_DRIVER: rate_row}),
        "rateRevision": {
            "source": SOURCE,
            "matchesMarketDate": all(updates.get(series, {}).get("observation_date") == market_date for series in RATE_SERIES),
            "previous": {
                series: {key: current[series].get(key) for key in ("value", "change", "observation_date")}
                for series in updates
                if series in current
            },
        },
    }


def _rate_text(bundle: dict[str, Any]) -> str:
    row = next((item for item in bundle.get("macro", []) if item.get("series") == "DGS10"), {})
    change = row.get("change")
    change_text = f"{change:+.2f}" if isinstance(change, (int, float)) else "—"
    return f"{row.get('value')}% ({change_text}) @ {_date(row.get('observation_date'))}"


def _rate_reaction(bundle: dict[str, Any]) -> str | None:
    return next((row.get("confirmation") for row in bundle.get("transmissions", []) if row.get("driver") == RATE_DRIVER), None)


def run(
    store: Any,
    output: Path,
    *,
    dry_run: bool,
    fetch: Callable[[Iterable[int]], pd.DataFrame],
) -> dict[str, Any]:
    index = store.load("market-reports/index.json")
    if not index:
        raise RuntimeError("Market report index is missing")
    days = [entry["displayDate"] for entry in index.get("reports", [])]
    originals = {day: store.load(f"market-reports/{day}.json") for day in days}
    missing = [day for day, bundle in originals.items() if not bundle]
    if missing:
        raise RuntimeError(f"Indexed reports are missing: {missing}")
    if not originals:
        return {"dryRun": dry_run, "reports": 0, "updated": 0}
    market_dates = [pd.Timestamp(bundle["marketDate"]) for bundle in originals.values()]
    treasury = fetch(range(min(market_dates).year - 1, max(market_dates).year + 1))
    realigned = {day: realign_bundle(bundle, treasury) for day, bundle in originals.items()}
    updated = [day for day in days if realigned[day] is not originals[day]]
    changes = [
        {
            "displayDate": day,
            "marketDate": bundle["marketDate"],
            "before": _rate_text(originals[day]),
            "after": _rate_text(bundle),
            "matchesMarketDate": bundle.get("rateRevision", {}).get("matchesMarketDate"),
            "rateReactionBefore": _rate_reaction(originals[day]),
            "rateReactionAfter": _rate_reaction(bundle),
            "changed": day in updated,
        }
        for day, bundle in sorted(realigned.items())
    ]
    write_json(
        {"dryRun": dry_run, "reports": len(changes), "updated": len(updated), "changes": changes},
        output / "realign_rates_summary.json",
    )
    if dry_run or not updated:
        return {"dryRun": dry_run, "reports": len(changes), "updated": len(updated)}
    for day in updated:
        store.stage(f"market-reports/{day}.json", realigned[day])
    manifest = store.commit(details={"rateRealign": SOURCE})
    return {"dryRun": False, "reports": len(changes), "updated": len(updated), "releaseId": manifest["releaseId"]}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--output", type=Path, default=Path("action-output/realign-rates"))
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    result = run(ReportStore.from_environment("morning"), args.output, dry_run=args.dry_run, fetch=fetch_treasury_history)
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()

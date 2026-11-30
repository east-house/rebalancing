"""Fill post-split price gaps that Yahoo leaves empty.

After a stock split Yahoo can publish the split event and rebase the history while leaving
the sessions after the split without OHLC for days (SNDK 8:1 on 2026-11-20 stayed empty until
2026-11-27 and stalled every report). Those sessions are filled from Nasdaq's daily history,
only when:

* the Yahoo response carries a split dated on or before the expected session,
* the empty sessions are on or after that split date, and
* Nasdaq agrees with Yahoo's last completed close before the gap (same adjustment basis).

Nothing else changes: session dates still come from Yahoo's own rows and the expected-session
check that follows is unchanged, so a gap Nasdaq cannot cover still fails the collection.
"""

from __future__ import annotations

import logging
from typing import Any

import pandas as pd
import requests

LOGGER = logging.getLogger(__name__)

NASDAQ_HISTORY_URL = "https://api.nasdaq.com/api/quote/{symbol}/historical"
# Overlapping closes may differ by a dividend adjustment, never by a split ratio.
ANCHOR_TOLERANCE = 0.02
FILL_COLUMNS = ["open", "high", "low", "close", "volume"]


def split_dates(payload: dict[str, Any]) -> list[pd.Timestamp]:
    """Split sessions in a Yahoo chart payload, converted like Yahoo's own row timestamps."""

    splits = ((payload.get("events") or {}).get("splits") or {}).values()
    dates = []
    for split in splits:
        try:
            stamp = int(split["date"])
        except (KeyError, TypeError, ValueError):
            continue
        dates.append(pd.Timestamp(stamp, unit="s", tz="UTC").tz_convert(None).normalize())
    return sorted(dates)


def _number(value: Any) -> float | None:
    text = str(value or "").replace("$", "").replace(",", "").strip()
    try:
        number = float(text)
    except ValueError:
        return None
    return number if number > 0 else None


def fetch_nasdaq_history(symbol: str, start: pd.Timestamp, end: pd.Timestamp, *, timeout: int) -> pd.DataFrame:
    """Daily OHLCV from Nasdaq between two calendar dates (inclusive)."""

    response = requests.get(
        NASDAQ_HISTORY_URL.format(symbol=symbol.upper()),
        params={"assetclass": "stocks", "fromdate": f"{start:%Y-%m-%d}", "todate": f"{end:%Y-%m-%d}", "limit": 60},
        headers={"Accept": "application/json", "User-Agent": "rebalancing-market-report/1.0 data-pipeline"},
        timeout=timeout,
    )
    response.raise_for_status()
    rows = (((response.json() or {}).get("data") or {}).get("tradesTable") or {}).get("rows") or []
    records = []
    for row in rows:
        date = pd.to_datetime(row.get("date"), format="%m/%d/%Y", errors="coerce")
        values = {column: _number(row.get(column)) for column in FILL_COLUMNS}
        if pd.isna(date) or any(values[column] is None for column in ("open", "high", "low", "close")):
            continue
        records.append({"date": date.normalize(), **values})
    return pd.DataFrame(records, columns=["date", *FILL_COLUMNS])


def fill_split_gap(
    frame: pd.DataFrame,
    payload: dict[str, Any],
    symbol: str,
    expected: pd.Timestamp,
    *,
    timeout: int,
) -> tuple[pd.DataFrame, list[str]]:
    """Return the frame with empty post-split sessions filled, and the filled session dates."""

    splits = [date for date in split_dates(payload) if date <= expected]
    if not splits or frame.empty:
        return frame, []
    split_on = splits[-1]
    empty = frame["close"].isna() & frame["date"].ge(split_on) & frame["date"].le(expected)
    if not empty.any():
        return frame, []
    complete_before = frame.loc[frame["close"].notna() & frame["date"].lt(split_on)]
    if complete_before.empty:
        return frame, []
    anchor = complete_before.sort_values("date").iloc[-1]
    gap_dates = frame.loc[empty, "date"]
    try:
        fallback = fetch_nasdaq_history(symbol, anchor["date"], gap_dates.max(), timeout=timeout)
    except Exception as error:  # noqa: BLE001 - the unchanged readiness check reports the gap
        LOGGER.warning("%s split gap: Nasdaq history unavailable (%s)", symbol, error)
        return frame, []
    by_date = fallback.set_index("date")
    if anchor["date"] not in by_date.index or not set(gap_dates).issubset(by_date.index):
        LOGGER.warning("%s split gap: Nasdaq history does not cover %s", symbol, sorted(gap_dates.dt.date.astype(str)))
        return frame, []
    drift = by_date.at[anchor["date"], "close"] / float(anchor["close"]) - 1
    if abs(drift) > ANCHOR_TOLERANCE:
        LOGGER.warning("%s split gap: Nasdaq close differs from Yahoo by %.1f%% before the split; not filled", symbol, drift * 100)
        return frame, []
    result = frame.copy()
    for column in FILL_COLUMNS:
        result.loc[empty, column] = result.loc[empty, "date"].map(by_date[column]).to_numpy()
    filled = sorted(f"{date:%Y-%m-%d}" for date in gap_dates)
    LOGGER.warning("%s split on %s: filled empty Yahoo sessions %s from Nasdaq", symbol, f"{split_on:%Y-%m-%d}", filled)
    return result, filled

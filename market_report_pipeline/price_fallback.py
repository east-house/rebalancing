"""Fill sessions Yahoo never completed from Meritz Securities' daily candles.

Yahoo can leave a symbol's latest session without OHLC long after the close. (TECH and AES, first
blamed on Yahoo for 2026-12-02, had in fact stopped trading after their acquisitions closed; no
source has that session, so they are excluded by ``universe_exclusions`` instead.) After Yahoo's own
retries are exhausted, each symbol still missing the expected session is filled from Meritz
(read-only quote calls; only when MERITZ_APP_KEY and MERITZ_APP_SECRET are set), only when:

* the symbol already has completed history before the gap (Yahoo or cache), used as the anchor,
* Meritz returns the anchor session and the expected session, and
* Meritz's anchor close agrees with the existing close within ``ANCHOR_TOLERANCE``
  (same adjustment basis; a split or a different listing is rejected).

The Meritz rows are scaled by the anchor ratio so returns continue the existing series. Session
dates are Meritz's US session dates as listed; the expected session and the freshness gate that
follows are unchanged, so a symbol Meritz cannot cover still fails the collection.
"""

from __future__ import annotations

import logging

import pandas as pd

from .split_gap import ANCHOR_TOLERANCE, FILL_COLUMNS, _meritz_credentials, fetch_meritz_history

LOGGER = logging.getLogger(__name__)
PRICE_COLUMNS = ("open", "high", "low", "close")


def fill_from_meritz(
    symbol: str, frame: pd.DataFrame | None, expected: pd.Timestamp, *, timeout: int
) -> tuple[pd.DataFrame | None, list[str], str | None]:
    """Return (frame with Meritz sessions appended, filled session dates, reason when not filled)."""

    if _meritz_credentials() is None:
        return frame, [], "Meritz credentials are not set"
    expected = pd.Timestamp(expected).normalize()
    base = pd.DataFrame() if frame is None else frame.dropna(subset=["date", *PRICE_COLUMNS])
    base = base.loc[base["date"].lt(expected)] if not base.empty else base
    if base.empty:
        return frame, [], "no completed history to anchor Meritz prices"
    anchor = base.sort_values("date").iloc[-1]
    anchor_date = pd.Timestamp(anchor["date"]).normalize()
    try:
        candles = fetch_meritz_history(symbol, anchor_date, expected, timeout=timeout)
    except Exception as error:  # noqa: BLE001 - the unchanged freshness check reports the gap
        return frame, [], f"Meritz unavailable ({error})"
    by_date = candles.drop_duplicates("date", keep="last").set_index("date")
    if anchor_date not in by_date.index or expected not in by_date.index:
        return frame, [], "Meritz does not cover the anchor and expected sessions"
    ratio = float(anchor["close"]) / float(by_date.at[anchor_date, "close"])
    if abs(ratio - 1) > ANCHOR_TOLERANCE:
        return frame, [], f"Meritz close differs from the existing series by {(ratio - 1) * 100:.1f}%"
    added = by_date.loc[(by_date.index > anchor_date) & (by_date.index <= expected), FILL_COLUMNS].reset_index()
    for column in PRICE_COLUMNS:
        added[column] = added[column] * ratio
    added["ticker"] = str(symbol).upper()
    if "provider_symbol" in base.columns:
        added["provider_symbol"] = anchor.get("provider_symbol")
    kept = frame.loc[frame["date"].le(anchor_date)]
    result = pd.concat([kept, added.reindex(columns=kept.columns)], ignore_index=True).sort_values("date")
    filled = [f"{date:%Y-%m-%d}" for date in added["date"]]
    LOGGER.warning("%s: filled sessions %s that Yahoo left incomplete from Meritz daily candles", symbol, filled)
    return result.reset_index(drop=True), filled, None

"""Drop S&P 500 and theme members that no longer trade but are still listed.

The membership comes from Wikipedia, which can keep an acquired company listed for days after its
shares stop trading (AES and Bio-Techne both stopped before the open of the 2026-12-02 session and
were still listed on 2026-12-05). Their prices can never become fresh, so collecting them only
fails the freshness check.

``delisted_symbols`` in the config maps each ticker to the first US session in which it no longer
traded. A member is excluded only from reports whose expected US session is on or after that date,
so reports for sessions it still traded are built exactly as before.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

import pandas as pd


def _parse_exclusions(delisted: Any) -> dict[str, pd.Timestamp]:
    if delisted is None:
        return {}
    if not isinstance(delisted, Mapping):
        raise ValueError("delisted_symbols must map tickers to the first US session without trading")
    parsed = {}
    for ticker, stopped in delisted.items():
        session = pd.to_datetime(stopped, format="%Y-%m-%d", errors="coerce") if stopped is not None else pd.NaT
        if pd.isna(session):
            raise ValueError(f"delisted_symbols[{ticker!r}] must be a YYYY-MM-DD US session date, got {stopped!r}")
        parsed[str(ticker).strip().upper()] = pd.Timestamp(session).normalize()
    return parsed


def exclude_delisted_members(
    universe: pd.DataFrame, delisted: Any, expected_session: pd.Timestamp
) -> tuple[pd.DataFrame, list[str]]:
    """Return (members still trading in ``expected_session``, sorted excluded tickers)."""

    stopped_by_ticker = _parse_exclusions(delisted)
    session = pd.Timestamp(expected_session).normalize()
    stopped = {ticker for ticker, first_missing in stopped_by_ticker.items() if session >= first_missing}
    tickers = universe["ticker"].astype(str).str.strip().str.upper()
    drop = tickers.isin(stopped)
    return universe.loc[~drop].reset_index(drop=True), sorted(set(tickers[drop]))


def exclude_delisted_theme_members(config: Mapping[str, Any], expected_session: pd.Timestamp) -> tuple[dict[str, Any], list[str]]:
    """Return (a config whose themes hold only members still trading, sorted excluded tickers).

    Without this a theme member's last price stays in the cache and it can still be named leader."""

    session = pd.Timestamp(expected_session).normalize()
    stopped = {ticker for ticker, first in _parse_exclusions(config.get("delisted_symbols")).items() if session >= first}
    themes: dict[str, Any] = {}
    excluded: set[str] = set()
    for theme, definition in config["themes"].items():
        members = [str(member) for member in definition["members"]]
        excluded |= {member for member in members if member.upper() in stopped}
        themes[theme] = {**definition, "members": [member for member in members if member.upper() not in stopped]}
    return {**config, "themes": themes}, sorted(excluded)

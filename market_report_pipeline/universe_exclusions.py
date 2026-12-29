"""Drop S&P 500 and theme members that no longer trade but are still listed.

The membership comes from Wikipedia, which can keep an acquired company listed for days after its
shares stop trading, and the theme baskets are a fixed list. Which members stopped is read from the
prices themselves: one whose newest price is ``STOPPED_SESSIONS`` or more sessions older than the
session the other symbols already have. Every symbol is still requested once a day, so one that
resumes trading (a long halt) comes back by itself.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from typing import Any

import pandas as pd

#: Sessions without a price before a member counts as no longer trading. Shorter gaps are treated as
#: late data: they are retried, and tolerated within ``minimum_fresh_ratio``.
STOPPED_SESSIONS = 3


def stopped_symbols(
    latest: Mapping[str, pd.Timestamp], sessions: Iterable[pd.Timestamp], limit: int
) -> dict[str, pd.Timestamp]:
    """Symbols without a price in the last sessions, with the date of their newest price.

    ``sessions`` are the dates of a series known to be complete (the benchmark). More than ``limit``
    symbols missing at once is a provider outage, not delistings, so nothing is excluded then."""

    recent = sorted({pd.Timestamp(day).normalize() for day in sessions})[-STOPPED_SESSIONS:]
    if len(recent) < STOPPED_SESSIONS:
        return {}
    stopped = {symbol: pd.Timestamp(day) for symbol, day in latest.items() if pd.Timestamp(day).normalize() < recent[0]}
    return dict(sorted(stopped.items())) if len(stopped) <= limit else {}


def without_members(universe: pd.DataFrame, stopped: Iterable[str]) -> tuple[pd.DataFrame, list[str]]:
    """Return (members still trading, sorted excluded tickers)."""

    names = set(stopped)
    tickers = universe["ticker"].astype(str).str.strip().str.upper()
    drop = tickers.isin(names)
    return universe.loc[~drop].reset_index(drop=True), sorted(set(tickers[drop]))


def without_theme_members(config: Mapping[str, Any], stopped: Iterable[str]) -> tuple[dict[str, Any], list[str]]:
    """Return (a config whose themes hold only members still trading, sorted excluded tickers)."""

    names = set(stopped)
    themes: dict[str, Any] = {}
    excluded: set[str] = set()
    for theme, definition in config["themes"].items():
        members = [str(member) for member in definition["members"]]
        excluded |= {member for member in members if member.upper() in names}
        themes[theme] = {**definition, "members": [member for member in members if member.upper() not in names]}
    return {**config, "themes": themes}, sorted(excluded)

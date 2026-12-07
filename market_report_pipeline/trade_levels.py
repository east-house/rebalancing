"""Price levels the trading report turns into entry and stop conditions.

For each leader, theme ETF and sector ETF this records the last close, the 20- and 50-day
averages, the prior 55-session closing high (the breakout level the chart phase already uses),
the 20-session low (swing low), the 14-session ATR and a stop two ATRs below the close. The
trading report chooses which level is the stop from the setup; this module only measures.
Everything is computed from rows up to the market date already in ``prices``.
"""

from __future__ import annotations

from typing import Any, Callable, Mapping

import numpy as np
import pandas as pd

ATR_WINDOW = 14
ATR_STOP_MULTIPLE = 2.0
BREAKOUT_LOOKBACK = 55  # same window as the chart phase's breakout test
SWING_LOOKBACK = 20
MIN_SESSIONS = BREAKOUT_LOOKBACK + 1

LEVEL_COLUMNS = ["ticker", "role", "group", "date", "close", "ma20", "ma50", "prior_high_55", "swing_low_20",
                 "atr14", "atr_stop", "chart_phase"]
MEASURED = LEVEL_COLUMNS[4:11]


def _value(series: pd.Series) -> float:
    return float(series.iloc[-1]) if not series.empty and pd.notna(series.iloc[-1]) else np.nan


def price_levels(group: pd.DataFrame) -> dict[str, Any]:
    """Levels for one ticker's rows (date, close, high, low); too short a history gives NaN."""

    frame = group.sort_values("date").dropna(subset=["close"])
    if len(frame) < MIN_SESSIONS:
        return {"date": frame["date"].iloc[-1] if len(frame) else pd.NaT, **{key: np.nan for key in MEASURED}}
    close = frame["close"]
    high = frame["high"].fillna(close)
    low = frame["low"].fillna(close)
    previous = close.shift(1)
    true_range = pd.concat([high - low, (high - previous).abs(), (low - previous).abs()], axis=1).max(axis=1)
    atr = _value(true_range.rolling(ATR_WINDOW).mean())
    last = float(close.iloc[-1])
    return {
        "date": frame["date"].iloc[-1],
        "close": last,
        "ma20": _value(close.rolling(20).mean()),
        "ma50": _value(close.rolling(50).mean()),
        "prior_high_55": _value(previous.rolling(BREAKOUT_LOOKBACK).max()),
        "swing_low_20": float(low.tail(SWING_LOOKBACK).min()),
        "atr14": atr,
        "atr_stop": last - ATR_STOP_MULTIPLE * atr if pd.notna(atr) else np.nan,
    }


def _targets(leaders: pd.DataFrame, config: Mapping[str, Any]) -> list[tuple[str, str, str]]:
    """(ticker, role, group) for every leader, theme ETF and sector ETF; the first role wins per ticker."""

    targets: list[tuple[str, str, str]] = []
    for _, row in leaders.iterrows():
        targets.append((str(row["ticker"]), f"{row['scope']}_leader", str(row["group"])))
    for theme, spec in (config.get("themes") or {}).items():
        targets.append((str(spec["proxy"]), "theme_etf", str(theme)))
    for sector, ticker in (config.get("sector_proxies") or {}).items():
        targets.append((str(ticker), "sector_etf", str(sector)))
    seen: set[str] = set()
    unique = []
    for target in targets:
        if target[0] not in seen:
            seen.add(target[0])
            unique.append(target)
    return unique


def build_trade_levels(
    prices: pd.DataFrame,
    leaders: pd.DataFrame,
    config: Mapping[str, Any],
    chart_phase: Callable[[pd.DataFrame], str],
) -> pd.DataFrame:
    by_ticker = {str(ticker): group for ticker, group in prices.groupby("ticker", sort=False)}
    rows = []
    for ticker, role, group_name in _targets(leaders, config):
        group = by_ticker.get(ticker)
        if group is None or group["close"].dropna().empty:
            continue
        ordered = group.sort_values("date").dropna(subset=["close"])
        rows.append({"ticker": ticker, "role": role, "group": group_name, **price_levels(ordered),
                     "chart_phase": chart_phase(ordered)})
    return pd.DataFrame(rows, columns=LEVEL_COLUMNS)


# Daily bars the trading report draws as a candle chart beside each candidate's stop.
CANDLE_SESSIONS = 60
CANDLE_COLUMNS = ["ticker", "date", "open", "high", "low", "close"]


def build_trade_candles(prices: pd.DataFrame, tickers: list[str], sessions: int = CANDLE_SESSIONS) -> pd.DataFrame:
    """The last ``sessions`` complete daily bars of each ticker in ``prices`` (already cut at the market date).

    A bar missing its open, high or low is skipped rather than drawn from the close.
    """

    wanted = set(tickers)
    frame = prices.loc[prices["ticker"].astype(str).isin(wanted), CANDLE_COLUMNS]
    frame = frame.dropna(subset=["open", "high", "low", "close"]).sort_values(["ticker", "date"])
    return frame.groupby("ticker", sort=False).tail(sessions).reset_index(drop=True)


def candles_by_ticker(rows: list[dict[str, Any]]) -> dict[str, list[list[Any]]]:
    """``{ticker: [[date, open, high, low, close], ...]}`` with prices rounded to 4 decimals."""

    result: dict[str, list[list[Any]]] = {}
    for row in rows:
        date = row["date"]
        day = date.strftime("%Y-%m-%d") if hasattr(date, "strftime") else str(date)[:10]
        result.setdefault(str(row["ticker"]), []).append(
            [day, *(round(float(row[key]), 4) for key in ("open", "high", "low", "close"))])
    return result

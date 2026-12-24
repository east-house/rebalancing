"""The four market phases and the swing method of each (user decision, 2026-12-23).

The market report's state (market_state.classify_state) describes the market in eight states. The swing
account trades four phases built on the same S&P 500 rules, chosen in a 2018-2025 study (fitted on
2022-2025, checked on 2018-2021) and checked again on 2026:

* 하락 (downtrend): the report's 하락 추세 rule (S&P 500 below its 50- and 200-day averages, or 10% or more
  below its 52-week closing high), split by VIX: 하락·공포 at VIX 25 or more, else 하락·완만.
* 추세 상승 (trend up): the report's 상승 states (above both averages, less than 5% below the high) with the
  S&P 500 more than TREND_GAP50 above its 50-day average.
* 보합 (range): every other day.

A phase changes only after CONFIRM_SESSIONS market dates in a row of the new raw phase (the raw phase of each
date uses closes up to that date only). The phase of a market date applies to the report's tradeDate, as
every other part of the report does; no date is converted here.

The method of each phase (the account buys these at the tradeDate's open):

* 추세 상승: of the 19 sector/theme ETFs, the 3 above their 50-day average with the highest 60-day return.
* 보합: of the 19 ETFs, the 3 above their 200-day average with the largest 5-day fall.
* 하락·완만: the trading report's priority candidates, except those in the S&P 500 members' top 20% by 60-day
  return or by distance above the 50-day average; ×0.5 size. On a rebound date (user decision 2026-12-24) it
  buys instead the 3 of the 11 sector ETFs above their 50-day average with the highest 60-day return, also
  ×0.5. A rebound date is one where the share of members above their own 20-day average rose by
  REBOUND_BREADTH_GAIN or more over REBOUND_SESSIONS market dates, or the dollar ETF closed below its 20-day
  average (2018-2025 study: both told the next 10 sessions apart in 2022-2025 and again in 2018-2021).
* 하락·공포: no buy on the first 3 market dates of the phase; from the 4th, the 3 ETFs ranked by 60-day beta,
  distance below the 52-week high and 60-day weakness; ×1.33 size.

ETF picks get the report's ATR convention: stop entry − 2 ATR, take-profits + 2 / + 4 ATR (14-session ATR).
These are rule-based conditions, never a buy or sell recommendation.
"""

from __future__ import annotations

import math
from typing import Any, Iterable

import numpy as np
import pandas as pd

PHASE_VERSION = 2
TREND_UP, RANGE, DOWN_MILD, DOWN_FEAR = "추세 상승", "보합", "하락·완만", "하락·공포"
PHASES = (TREND_UP, RANGE, DOWN_MILD, DOWN_FEAR)
#: S&P 500 distance above its 50-day average that splits the report's 상승 states (fitted on 2022-2025).
TREND_GAP50 = 0.028
FEAR_VIX = 25.0
CONFIRM_SESSIONS = 3
DOWNTREND_DRAWDOWN = -0.10
CORRECTION_DRAWDOWN = -0.05
#: Market dates of the 하락·공포 phase without a new buy.
FEAR_WAIT_SESSIONS = 3
PICKS = 3
#: Members above this quantile of 60-day return or of distance above the 50-day average are 'strong'.
STRONG_QUANTILE = 0.8
#: Size of each buy relative to the usual slot; None keeps the trading report's size guide.
SIZE = {TREND_UP: None, RANGE: None, DOWN_MILD: 0.5, DOWN_FEAR: 1.33}
#: How the rest of a position is sold after the first take-profit on a session of this phase.
EXIT_TRAIL, EXIT_DEFAULT = "trail", "default"
EXITS = {TREND_UP: EXIT_TRAIL, RANGE: EXIT_DEFAULT, DOWN_MILD: EXIT_DEFAULT, DOWN_FEAR: EXIT_DEFAULT}
ATR_SESSIONS = 14
STOP_ATR, TARGET1_ATR, TARGET2_ATR = 2.0, 2.0, 4.0
SETUP = {TREND_UP: "모멘텀", RANGE: "눌림", DOWN_MILD: "반등 모멘텀", DOWN_FEAR: "반등"}
#: 하락·완만 rebound signal: breadth (members above their own BREADTH_AVERAGE-day average) up this much over
#: REBOUND_SESSIONS market dates, or the dollar ETF below its DOLLAR_AVERAGE-day average.
REBOUND_BREADTH_GAIN = 0.20
REBOUND_SESSIONS = 10
BREADTH_AVERAGE = 20
DOLLAR_AVERAGE = 20
DOLLAR_KEY = "US Dollar ETF proxy"
HISTORY_SHOWN = 10
#: Beta of the ETFs is measured against this fund's daily returns.
BENCHMARK = "SPY"


def etf_tickers(config: dict[str, Any]) -> list[str]:
    """The 11 sector ETFs and the configured theme ETFs (19 at the time of the study)."""

    sectors = [str(value) for value in config["sector_proxies"].values()]
    themes = [str(item["proxy"]) for item in config["themes"].values()]
    return list(dict.fromkeys([*sectors, *themes]))


def sector_tickers(config: dict[str, Any]) -> list[str]:
    """The 11 sector ETFs (the 하락·완만 rebound buys only these, not the theme ETFs)."""

    return list(dict.fromkeys(str(value) for value in config["sector_proxies"].values()))


def raw_phase(gap50: float, gap200: float, drawdown: float, vix: float) -> str:
    """The phase of one market date from its own values (the report's 하락 추세 and 상승 rules)."""

    if (gap50 < 0 and gap200 < 0) or drawdown <= DOWNTREND_DRAWDOWN:
        return DOWN_FEAR if vix >= FEAR_VIX else DOWN_MILD
    if gap50 >= 0 and gap200 >= 0 and drawdown > CORRECTION_DRAWDOWN and gap50 > TREND_GAP50:
        return TREND_UP
    return RANGE


def confirm(raw: list[str], sessions: int = CONFIRM_SESSIONS) -> list[str]:
    """Switch to a new phase only after ``sessions`` dates in a row of it (each date sees only earlier ones)."""

    if not raw:
        return []
    out, current, candidate, count = [], raw[0], None, 0
    for value in raw:
        if value == current:
            candidate, count = None, 0
        elif value == candidate:
            count += 1
        else:
            candidate, count = value, 1
        if candidate is not None and count >= sessions:
            current, candidate, count = candidate, None, 0
        out.append(current)
    return out


def _closes(prices: pd.DataFrame, ticker: str, market_date: pd.Timestamp, column: str = "close") -> pd.Series:
    rows = prices.loc[prices["ticker"].eq(ticker) & prices["date"].le(market_date)].sort_values("date")
    return rows.set_index(pd.to_datetime(rows["date"]))[column].dropna()


def phase_history(prices: pd.DataFrame, config: dict[str, Any], market_date: pd.Timestamp) -> pd.DataFrame:
    """Raw and confirmed phase of every S&P 500 market date up to ``market_date`` with a full 52-week window."""

    index = _closes(prices, str(config["indices"]["S&P 500"]), market_date)
    vix = _closes(prices, str(config["risk_assets"]["VIX"]), market_date).reindex(index.index).ffill()
    frame = pd.DataFrame({
        "gap50": index / index.rolling(50).mean() - 1,
        "gap200": index / index.rolling(200).mean() - 1,
        "drawdown": index / index.rolling(252).max() - 1,
        "vix": vix,
    }).dropna()
    if frame.empty:
        return frame.assign(raw=[], phase=[], age=[])
    raw = [raw_phase(*row) for row in frame[["gap50", "gap200", "drawdown", "vix"]].itertuples(index=False)]
    phases = confirm(raw)
    ages, run = [], 0
    for position, value in enumerate(phases):
        run = run + 1 if position and phases[position - 1] == value else 1
        ages.append(run)
    return frame.assign(raw=raw, phase=phases, age=ages)


def _wide(prices: pd.DataFrame, tickers: Iterable[str], market_date: pd.Timestamp, sessions: pd.DatetimeIndex
          ) -> dict[str, pd.DataFrame]:
    rows = prices.loc[prices["ticker"].isin(list(tickers)) & prices["date"].le(market_date)]
    out = {}
    for column in ("close", "high", "low"):
        table = rows.pivot_table(index="date", columns="ticker", values=column)
        table.index = pd.to_datetime(table.index)
        # Market-date rows only: a futures or index row on a market holiday would blank every rolling window.
        out[column] = table.reindex(sessions)
    return out


def instrument_metrics(prices: pd.DataFrame, tickers: list[str], benchmark: str, market_date: pd.Timestamp,
                       sessions: pd.DatetimeIndex) -> pd.DataFrame:
    """Per-ticker values on ``market_date``: close, ATR, 60/5-day return, 50/200-day position, beta, 52-week distance."""

    wide = _wide(prices, [*tickers, benchmark], market_date, sessions)
    close, high, low = wide["close"], wide["high"], wide["low"]
    if close.empty or close.index[-1] != market_date:
        return pd.DataFrame()
    previous = close.shift(1)
    true_range = np.maximum(np.maximum(high - low, (high - previous).abs()), (low - previous).abs())
    returns = close.pct_change(fill_method=None)
    market = returns[benchmark] if benchmark in returns else pd.Series(np.nan, index=returns.index)
    covariance = returns.mul(market, axis=0).rolling(60).mean() - returns.rolling(60).mean().mul(market.rolling(60).mean(), axis=0)
    beta = covariance.div(market.rolling(60).var(ddof=0), axis=0)
    last = close.index[-1]
    frame = pd.DataFrame({
        "close": close.loc[last],
        "atr": true_range.rolling(ATR_SESSIONS).mean().loc[last],
        "mom60": (close / close.shift(60) - 1).loc[last],
        "ret5": (close / close.shift(5) - 1).loc[last],
        "gap50": (close / close.rolling(50).mean() - 1).loc[last],
        "above200": (close > close.rolling(200).mean()).loc[last],
        "beta60": beta.loc[last],
        "off_high": (close / close.rolling(252).max() - 1).loc[last],
    })
    return frame.loc[[ticker for ticker in tickers if ticker in frame.index]]


def _finite(value: Any) -> bool:
    return isinstance(value, (int, float, np.floating)) and not isinstance(value, bool) and math.isfinite(float(value))


def plan_item(ticker: str, name: str, row: pd.Series, setup: str) -> dict[str, Any] | None:
    """One buy line with the report's ATR levels; None without a usable close or ATR."""

    close, atr = row.get("close"), row.get("atr")
    if not (_finite(close) and _finite(atr)) or float(atr) <= 0:
        return None
    close, atr = float(close), float(atr)

    def metric(key: str) -> float | None:
        return round(float(row[key]), 6) if _finite(row.get(key)) else None

    return {"ticker": ticker, "name": name, "kind": "ETF", "setup": setup, "reference": round(close, 4),
            "stop": round(close - STOP_ATR * atr, 4), "stopBasis": f"ATR {STOP_ATR:g}배", "atr": round(atr, 4),
            "target1": round(close + TARGET1_ATR * atr, 4), "target2": round(close + TARGET2_ATR * atr, 4), "mddTarget": None,
            "metrics": {"return60d": metric("mom60"), "return5d": metric("ret5"), "ma50Gap": metric("gap50"),
                        "beta60": metric("beta60"), "drawdown52w": metric("off_high")}}


def _take(order: Iterable[str], metrics: pd.DataFrame, names: dict[str, str], setup: str) -> list[dict[str, Any]]:
    picked = []
    for ticker in order:
        item = plan_item(ticker, names.get(ticker, ticker), metrics.loc[ticker], setup)
        if item:
            picked.append(item)
        if len(picked) == PICKS:
            break
    return picked


def etf_picks(phase: str, age: int, metrics: pd.DataFrame, names: dict[str, str]) -> list[dict[str, Any]]:
    """The ETFs the phase's method buys (none in 하락·완만 or the first days of 하락·공포)."""

    if metrics.empty or phase == DOWN_MILD:
        return []
    if phase == TREND_UP:
        rows = metrics.loc[metrics["gap50"] > 0, "mom60"].dropna().sort_values(ascending=False, kind="stable")
        return _take(rows.index, metrics, names, SETUP[phase])
    if phase == RANGE:
        rows = metrics.loc[metrics["above200"].astype(bool), "ret5"].dropna().sort_values(kind="stable")
        return _take(rows.index, metrics, names, SETUP[phase])
    if age <= FEAR_WAIT_SESSIONS:
        return []
    scores = pd.DataFrame({"beta": metrics["beta60"], "deep": -metrics["off_high"], "weak": -metrics["mom60"]}).dropna()
    order = scores.rank(pct=True).mean(axis=1).sort_values(ascending=False, kind="stable").index
    return _take(order, metrics, names, SETUP[phase])


def strong_tickers(prices: pd.DataFrame, members: list[str], candidates: list[str], market_date: pd.Timestamp,
                   sessions: pd.DatetimeIndex) -> list[str]:
    """Candidates above the members' 80th percentile of 60-day return or of distance above the 50-day average."""

    if not candidates:
        return []
    wide = _wide(prices, sorted({*members, *candidates}), market_date, sessions)["close"]
    if wide.empty or wide.index[-1] != market_date:
        return []
    mom60 = (wide / wide.shift(60) - 1).iloc[-1]
    gap50 = (wide / wide.rolling(50).mean() - 1).iloc[-1]
    known = [ticker for ticker in members if ticker in wide.columns]
    cut_mom, cut_gap = mom60.reindex(known).quantile(STRONG_QUANTILE), gap50.reindex(known).quantile(STRONG_QUANTILE)
    return sorted(ticker for ticker in set(candidates) if ticker in wide.columns
                  and (mom60.get(ticker, np.nan) > cut_mom or gap50.get(ticker, np.nan) > cut_gap))


def _breadth(close: pd.DataFrame, members: list[str], position: int) -> float | None:
    """Share of ``members`` above their own BREADTH_AVERAGE-day average at row ``position`` (None without data)."""

    known = [ticker for ticker in members if ticker in close.columns]
    if not known or len(close.index) <= abs(position):
        return None
    average = close[known].rolling(BREADTH_AVERAGE).mean().iloc[position]
    last = close[known].iloc[position]
    usable = average.notna() & last.notna()
    return float((last[usable] > average[usable]).mean()) if usable.any() else None


def rebound_signal(prices: pd.DataFrame, config: dict[str, Any], members: list[str], market_date: pd.Timestamp,
                   sessions: pd.DatetimeIndex) -> dict[str, Any]:
    """The 하락·완만 rebound signal of ``market_date`` (closes up to that date only)."""

    dollar = config.get("risk_assets", {}).get(DOLLAR_KEY)
    close = _wide(prices, [*members, *([str(dollar)] if dollar else [])], market_date, sessions)["close"]
    now = _breadth(close, members, -1)
    before = _breadth(close, members, -1 - REBOUND_SESSIONS)
    change = None if now is None or before is None else now - before
    below = None
    if dollar and str(dollar) in close.columns:
        series = close[str(dollar)]
        average = series.rolling(DOLLAR_AVERAGE).mean().iloc[-1]
        if _finite(series.iloc[-1]) and _finite(average):
            below = bool(series.iloc[-1] < average)
    thrust = change is not None and change >= REBOUND_BREADTH_GAIN - 1e-12
    return {"on": bool(thrust or below), "breadth": None if now is None else round(now, 4),
            "breadthChange": None if change is None else round(change, 4), "dollarBelowAvg": below}


def rebound_picks(metrics: pd.DataFrame, names: dict[str, str]) -> list[dict[str, Any]]:
    """The sector ETFs a 하락·완만 rebound buys: above the 50-day average, highest 60-day return first."""

    if metrics.empty:
        return []
    rows = metrics.loc[metrics["gap50"] > 0, "mom60"].dropna().sort_values(ascending=False, kind="stable")
    return _take(rows.index, metrics, names, SETUP[DOWN_MILD])


def build_market_phase(prices: pd.DataFrame, config: dict[str, Any], market_date: pd.Timestamp, members: list[str],
                       candidates: list[str], names: dict[str, str] | None = None) -> dict[str, Any] | None:
    """The bundle's ``marketPhase``: the phase of ``market_date`` and the swing plan of that phase."""

    market_date = pd.Timestamp(market_date).normalize()
    prices = prices.assign(date=pd.to_datetime(prices["date"]).dt.normalize())
    history = phase_history(prices, config, market_date)
    if history.empty or history.index[-1] != market_date:
        return None
    today = history.iloc[-1]
    phase, age = str(today["phase"]), int(today["age"])
    sessions = pd.DatetimeIndex(_closes(prices, str(config["indices"]["S&P 500"]), market_date).index)
    etfs = etf_tickers(config)
    picks: list[dict[str, Any]] = []
    excluded: list[str] = []
    rebound: dict[str, Any] | None = None
    if phase == DOWN_MILD:
        excluded = strong_tickers(prices, members, candidates, market_date, sessions)
        rebound = rebound_signal(prices, config, members, market_date, sessions)
        if rebound["on"]:
            metrics = instrument_metrics(prices, sector_tickers(config), BENCHMARK, market_date, sessions)
            picks = rebound_picks(metrics, names or {})
    else:
        metrics = instrument_metrics(prices, etfs, BENCHMARK, market_date, sessions)
        picks = etf_picks(phase, age, metrics, names or {})
    shown = history.tail(HISTORY_SHOWN)
    return {
        "version": PHASE_VERSION,
        "marketDate": market_date.strftime("%Y-%m-%d"),
        "phase": phase,
        "rawPhase": str(today["raw"]),
        "age": age,
        "confirmSessions": CONFIRM_SESSIONS,
        "inputs": {key: round(float(today[key]), 6) for key in ("gap50", "gap200", "drawdown", "vix")},
        "sizeMultiplier": SIZE[phase],
        "exits": EXITS[phase],
        "fearWaitSessions": FEAR_WAIT_SESSIONS,
        "candidates": picks,
        "excluded": excluded,
        "rebound": rebound,
        "universe": etfs,
        "history": [{"marketDate": stamp.strftime("%Y-%m-%d"), "raw": str(row["raw"]), "phase": str(row["phase"])}
                    for stamp, row in shown.iterrows()],
    }


def etf_names(config: dict[str, Any], sector_names: dict[str, str] | None = None) -> dict[str, str]:
    """Display names of the ETFs: the sector's Korean name, or the theme's name."""

    sector_names = sector_names or {}
    names = {str(ticker): f"{sector_names.get(sector, sector).split(' (')[0]} ETF" for sector, ticker in config["sector_proxies"].items()}
    names.update({str(item["proxy"]): f"{theme} ETF" for theme, item in config["themes"].items()})
    return names


def bundle_candidate_tickers(bundle: dict[str, Any]) -> list[str]:
    """Every ticker the trading report can list as a swing candidate (leaders and theme ETFs)."""

    leaders = [str(row.get("ticker")) for row in bundle.get("leaders") or [] if row.get("ticker")]
    themes = [str(row.get("proxy")) for row in bundle.get("themes") or [] if row.get("proxy")]
    levels = [str(row.get("ticker")) for row in bundle.get("tradeLevels") or [] if row.get("ticker")]
    return sorted({*leaders, *themes, *levels})

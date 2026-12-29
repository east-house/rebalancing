"""Swing mock account: buys the trading report's priority candidates at the US open, checks the
stop and take-profit levels on 5-minute bars every hour and settles the session after the close.

Every run is the same command; what it does follows from the clock and the XNYS calendar:

* before the open: nothing;
* during the session: buys today's candidates once (at the first bar's open when the run is
  within OPEN_WINDOW of the open, otherwise at the open of the latest bar and marked as late),
  then applies the exit rules to every completed 5-minute bar not checked yet;
* after the close: checks the remaining bars, applies the daily rules (trailing exit, holding
  limits) at the last bar's close and saves the session's 5-minute bars for the chart.

Bars come from Meritz real-time 5-minute candles (extended hours included, kept for the chart);
Yahoo is used only when Meritz fails or cannot reach back far enough. The rules use regular-session
bars only. A session left unsettled by a missed run is settled by the next run. Runs are idempotent, so a
duplicate start (Worker cron and GitHub schedule) changes nothing. The candidates come from the
market report whose ``tradeDate`` is the session (no date conversion here); the levels are the
trading page's (scripts/swing/swingPlan.ts). The session date is the XNYS session of the run's
New York calendar day; no other report date or schedule is touched.
"""

from __future__ import annotations

import argparse
import json
import logging
import math
import subprocess
import tempfile
import time
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Callable
from zoneinfo import ZoneInfo

import pandas as pd
import requests

from .meritz_quotes import MeritzUnavailable, fetch_minute_bars
from .phase_backfill import with_market_phase
from .report_store import ReportStore
from .report_time import market_calendar, utc_now
from .support import YAHOO_CHART_FALLBACK_URL, YAHOO_CHART_URL, yahoo_symbol

LOGGER = logging.getLogger(__name__)
NEW_YORK = ZoneInfo("America/New_York")
PROJECT_ROOT = Path(__file__).resolve().parents[1]

INITIAL_CASH = 10_000.0
#: One position gets at most this share of the initial cash (the trading page lists up to 5),
#: times the trading page's position-size guide for the day (×1 … ×0.25, see size_multiplier).
SLOTS = 5
#: Each side, the same rate as the long-term strategy accounts' default.
FEE_RATE = 0.001
FIRST_TARGET_SESSIONS = 10
MAX_HOLD_SESSIONS = 20
TRAIL_ATR = 3.0
#: Share of the position sold at the first point; the rest goes at FINAL_TARGET or the trailing exit.
FIRST_SELL_SHARE = 0.5
#: Where the rest goes after the first point: the nearer of the second point and the MDD point.
FINAL_NEAREST, FINAL_SECOND, FINAL_NONE = "가까운 쪽", "2차", "없음"
FINAL_TARGET = FINAL_NEAREST
#: Minimum (first point − price) / (price − stop) to buy; 0 means no check. The account required 1:1
#: on 2026-12-10 only: the daily-bar backtest of 2026-10-01..12-10 (swing_backtest.py) made +1.01%
#: with it against +4.94% without it (both sized), so it is off. buy() keeps the parameter for the backtest.
MIN_REWARD_RISK = 0.0
#: Hypothesis H-08, adopted 2026-12-16: no buy of this setup while the day's report says one of these
#: market states (the report's own state, carried in the plan's research snapshot). In the daily-bar
#: backtest of 2026-10-01..12-15 it made +4.59% against +4.11% and was no worse in either half; over
#: the account's own period 12-07..12-15 it made -0.59% against -1.15%.
SKIP_SETUP = "돌파"
SKIP_SETUP_STATES = ("하락 추세",)
#: Size boost (user request 2026-12-22): once at least BOOST_TRADES positions are closed and the profit
#: factor (gains ÷ losses) of the latest BOOST_TRADES is BOOST_ON_PF or more, each buy is BOOST_FACTOR ×
#: the usual amount (the report's size guide still applies); it returns to the usual amount once that
#: profit factor falls below BOOST_OFF_PF. Judged on the account's own closed trades (see size_boost).
BOOST_TRADES = 20
BOOST_ON_PF = 1.2
BOOST_OFF_PF = 1.0
BOOST_FACTOR = 1.5
BAR_SECONDS = 300


@dataclass(frozen=True)
class Exits:
    """The take-profit rules in one place, so the backtest and the replay can try others (2026-12-17).

    The defaults are the account's rules; the live account always runs ``EXITS``.
    """

    #: Share sold at the first point (1.0 = all of it).
    first_share: float = FIRST_SELL_SHARE
    #: The first point moved toward the entry price: price + scale × (report's first point − price).
    target1_scale: float = 1.0
    #: FINAL_NEAREST (second or MDD point, whichever is nearer), FINAL_SECOND, or FINAL_NONE (trailing exit only).
    final: str = FINAL_TARGET
    #: After the first point, sell at the close once it is this many ATR below the highest close.
    trail_atr: float = TRAIL_ATR
    #: Sell at the close when the first point is not reached within this many sessions.
    first_target_sessions: int = FIRST_TARGET_SESSIONS


EXITS = Exits()
#: Four-phase method (user decision 2026-12-23, market_phase.py): on a 추세 상승 session the rest of every
#: position goes only at the trailing exit, 4 ATR below the highest close (no second or MDD point). Other
#: phases keep EXITS. The phase is the one of the report whose tradeDate is the session.
PHASE_EXITS = {"추세 상승": Exits(final=FINAL_NONE, trail_atr=4.0)}
#: The largest size multiplier a plan may set (the four-phase method buys ×1.33 in 하락·공포).
MAX_SIZE_MULTIPLIER = 1.33
#: A first run this soon after the open still buys at the first bar's open.
OPEN_WINDOW = timedelta(minutes=15)
INDEX_KEY = "swing-reports/index.json"


def session_key(day: str) -> str:
    return f"swing-reports/sessions/{day}.json"


Bar = list  # [epoch seconds (bar start, UTC), open, high, low, close, volume or None]
#: (ticker, start, end, need): bars between start and end; the source must cover from `need`.
BarLoader = Callable[[str, datetime, datetime, datetime], list[Bar]]
#: The chart keeps the pre-market from 04:00 New York time (the open is 09:30).
PREMARKET = timedelta(hours=5, minutes=30)
PlanLoader = Callable[[str], dict | None]


# --------------------------------------------------------------------------------------------
# Data sources


def fetch_bars(symbol: str, start: datetime, end: datetime, *, retries: int = 4, timeout: int = 20,
               prepost: bool = False) -> list[Bar]:
    """5-minute bars from Yahoo Chart between two instants (bar starts, UTC): the regular session
    only, or with ``prepost`` also 04:00-09:30 and 16:00-20:00 New York (research records only)."""

    params = {"period1": int(start.timestamp()), "period2": int(end.timestamp()), "interval": "5m",
              "includePrePost": "true" if prepost else "false"}
    headers = {"Accept": "application/json", "User-Agent": "rebalancing-swing-account/1.0 data-pipeline"}
    last: Exception | None = None
    for attempt in range(1, retries + 1):
        url = (YAHOO_CHART_URL if attempt % 2 else YAHOO_CHART_FALLBACK_URL).format(symbol=yahoo_symbol(symbol))
        try:
            response = requests.get(url, params=params, headers=headers, timeout=timeout)
            response.raise_for_status()
            result = response.json()["chart"]["result"][0]
            quote = result["indicators"]["quote"][0]
            bars = []
            for index, stamp in enumerate(result.get("timestamp") or []):
                values = [quote[key][index] for key in ("open", "high", "low", "close")]
                if all(isinstance(value, (int, float)) and math.isfinite(value) for value in values):
                    volume = (quote.get("volume") or [None] * (index + 1))[index]
                    bars.append([int(stamp), *(round(float(value), 4) for value in values),
                                 int(volume) if isinstance(volume, (int, float)) and math.isfinite(volume) else None])
            return bars
        except Exception as error:  # noqa: BLE001 - retried, then raised with context
            last = error
            if attempt < retries:
                time.sleep(min(20, 2 ** attempt))
    raise RuntimeError(f"Yahoo 5m {symbol} 수집 실패: {last}") from last


class BarSource:
    """Meritz real-time 5-minute bars first (extended hours included); Yahoo regular-session bars when
    Meritz fails or its pages (about a day) do not reach back to `need` (a missed day being settled)."""

    def __init__(self, meritz: Callable = fetch_minute_bars, yahoo: Callable = fetch_bars):
        self.meritz, self.yahoo = meritz, yahoo
        self.used: dict[str, str] = {}

    def __call__(self, ticker: str, start: datetime, end: datetime, need: datetime) -> list[Bar]:
        try:
            bars, reached = self.meritz(ticker, start, end)
            if reached or (bars and bars[0][0] <= need.timestamp()):
                self.used[ticker] = "메리츠"
                return bars
            LOGGER.warning("%s: Meritz bars do not reach back to %s; using Yahoo", ticker, need.isoformat())
        except (MeritzUnavailable, requests.RequestException) as error:
            LOGGER.warning("%s: Meritz unavailable (%s); using Yahoo", ticker, error)
        self.used[ticker] = "Yahoo"
        return self.yahoo(ticker, start, end)


def load_plan(morning: ReportStore, day: str) -> dict | None:
    """The priority candidates of the market report made for session ``day`` (its tradeDate)."""

    bundle = morning.load(f"market-reports/{day}.json")
    if not bundle or bundle.get("tradeDate") != day:
        return None
    try:
        # Reports published before 2026-12-23 lack the four-phase plan; it is made from daily prices.
        bundle = with_market_phase(bundle)
    except Exception:  # noqa: BLE001 - without it the plan falls back to the trading report's candidates
        LOGGER.exception("four-phase plan for %s could not be made", day)
    with tempfile.TemporaryDirectory() as folder:
        source, target = Path(folder, "bundle.json"), Path(folder, "plan.json")
        source.write_text(json.dumps(bundle, ensure_ascii=False), encoding="utf-8")
        subprocess.run(["npx", "vite-node", "scripts/swing/swingPlan.ts", "--", str(source), str(target)],
                       cwd=PROJECT_ROOT, check=True)
        return json.loads(target.read_text(encoding="utf-8"))


# --------------------------------------------------------------------------------------------
# Account rules (pure: every function returns new values)


def new_account(start: str) -> dict:
    return {"schemaVersion": 1, "startDate": start, "initialCash": INITIAL_CASH, "cash": INITIAL_CASH,
            "feeRate": FEE_RATE, "positions": [], "trades": [], "days": [], "sessions": []}


def iso(stamp: float) -> str:
    return datetime.fromtimestamp(stamp, timezone.utc).isoformat().replace("+00:00", "Z")


def _replace(account: dict, position: dict | None, ticker: str) -> list[dict]:
    return [item for item in (position if item["ticker"] == ticker else item for item in account["positions"]) if item]


def _trade(account: dict, day: str, stamp: float, ticker: str, side: str, shares: int, price: float, fee: float,
           pnl: float, reason: str) -> dict:
    count = sum(1 for item in account["trades"] if item["date"] == day)
    return {"id": f"{day}-{count + 1}", "date": day, "at": iso(stamp), "ticker": ticker, "side": side, "shares": shares,
            "price": round(price, 4), "fee": round(fee, 4), "realizedPnl": round(pnl, 4), "reason": reason}


def sell(account: dict, position: dict, day: str, stamp: float, shares: int, price: float, reason: str) -> tuple[dict, dict | None]:
    """Sell ``shares`` of ``position``; returns the new account and the remaining position (None if closed)."""

    shares = min(shares, position["shares"])
    fee = shares * price * FEE_RATE
    removed = position["cost"] * shares / position["shares"]
    trade = _trade(account, day, stamp, position["ticker"], "SELL", shares, price, fee, shares * price - fee - removed, reason)
    left = position["shares"] - shares
    remaining = {**position, "shares": left, "cost": position["cost"] - removed} if left else None
    return ({**account, "cash": account["cash"] + shares * price - fee, "trades": [*account["trades"], trade],
             "positions": _replace(account, remaining, position["ticker"])}, remaining)


def final_target(position: dict, exits: Exits = EXITS) -> tuple[float, str] | None:
    """After the first point the rest goes at the nearer of the MDD point and the second point
    (or, with other ``exits``, at the second point only, or at no target: trailing exit only)."""

    if exits.final == FINAL_NONE:
        return None
    options = [(position["target2"], "2차 익절")]
    if exits.final == FINAL_NEAREST and position.get("mddTarget") and position["mddTarget"] > position["target1"]:
        options.append((position["mddTarget"], "MDD 익절"))
    return min(options)


def apply_bar(account: dict, ticker: str, bar: Bar, day: str, exits: Exits = EXITS) -> dict:
    """Exit rules on one completed bar. The stop is assumed hit before a target in the same bar."""

    position = next((item for item in account["positions"] if item["ticker"] == ticker), None)
    if position is None or bar[0] <= position["lastBarTs"]:
        return account
    stamp, open_, high, low = bar[0], bar[1], bar[2], bar[3]
    # The latest known price values the account between runs (cash + shares × lastPrice).
    position = {**position, "lastBarTs": stamp, "lastPrice": bar[4], "lastPriceAt": iso(stamp + BAR_SECONDS)}
    account = {**account, "positions": _replace(account, position, ticker)}
    if low <= position["stop"]:
        account, _ = sell(account, position, day, stamp, position["shares"], min(position["stop"], open_), f"손절({position['stopBasis']})")
        return account
    if not position["firstHit"] and high >= position["target1"]:
        part = math.floor(position["shares"] * exits.first_share) or position["shares"]
        label = "1차 익절(일부)" if exits.first_share < 1 else "1차 익절"
        account, position = sell(account, position, day, stamp, part, max(position["target1"], open_), label)
        if position is None:
            return account
        position = {**position, "firstHit": True}
        account = {**account, "positions": _replace(account, position, ticker)}
    if position["firstHit"] and (final := final_target(position, exits)) is not None:
        level, label = final
        if high >= level:
            account, _ = sell(account, position, day, stamp, position["shares"], max(level, open_), label)
    return account


def size_multiplier(plan: dict) -> float:
    """The trading page's size for the day (the report's guide ×1 … ×0.25, or the four-phase size up to
    MAX_SIZE_MULTIPLIER); a plan without one (unknown market state) keeps ×1."""

    value = plan.get("sizeMultiplier")
    return float(value) if isinstance(value, (int, float)) and 0 < value <= MAX_SIZE_MULTIPLIER else 1.0


def phase_exits(phase: str | None) -> Exits:
    """The take-profit rules of a session of this four-phase phase (EXITS when it has none of its own)."""

    return PHASE_EXITS.get(phase or "", EXITS)


def market_state(plan: dict) -> str | None:
    """The report's market state for the day, from the plan's research snapshot (None when unknown)."""

    value = ((plan.get("research") or {}).get("market") or {}).get("state")
    return value if isinstance(value, str) and value else None


def closed_lot_pnls(trades: list[dict]) -> list[float]:
    """Realized profit of each position, in the order the positions were fully sold."""

    left: dict[str, int] = {}
    pnl: dict[str, float] = {}
    done = []
    for trade in trades:
        ticker = trade["ticker"]
        if trade["side"] == "BUY":
            left[ticker], pnl[ticker] = left.get(ticker, 0) + trade["shares"], pnl.get(ticker, 0.0)
            continue
        left[ticker] = left.get(ticker, 0) - trade["shares"]
        pnl[ticker] = pnl.get(ticker, 0.0) + trade["realizedPnl"]
        if left[ticker] <= 0:
            done.append(pnl.pop(ticker))
            left.pop(ticker)
    return done


def profit_factor(pnls: list[float]) -> float:
    gains = sum(value for value in pnls if value > 0)
    losses = -sum(value for value in pnls if value < 0)
    return gains / losses if losses else math.inf if gains else 0.0


def size_boost(account: dict) -> float:
    """BOOST_FACTOR while the boost is on, else 1. Walks the closed positions in order: the boost turns on
    when the latest BOOST_TRADES reach BOOST_ON_PF and off when they fall below BOOST_OFF_PF."""

    pnls = closed_lot_pnls(account["trades"])
    on = False
    for end in range(BOOST_TRADES, len(pnls) + 1):
        factor = profit_factor(pnls[end - BOOST_TRADES:end])
        on = factor >= BOOST_ON_PF if not on else factor >= BOOST_OFF_PF
    return BOOST_FACTOR if on else 1.0


def setup_skip(item: dict, state: str | None) -> str | None:
    """The skip reason when the account does not buy this setup in this market state."""

    if item.get("setup") == SKIP_SETUP and state in SKIP_SETUP_STATES:
        return f"{state} {SKIP_SETUP} 제외"
    return None


def buy(account: dict, item: dict, day: str, stamp: float, price: float, late: bool,
        multiplier: float = 1.0, min_reward_risk: float = MIN_REWARD_RISK, exits: Exits = EXITS) -> tuple[dict, str | None]:
    """Buy one candidate; returns the account and a skip reason when nothing was bought."""

    if any(position["ticker"] == item["ticker"] for position in account["positions"]):
        return account, "이미 보유 중"
    if price <= item["stop"]:
        return account, "매수가가 손절선 아래"
    if price >= item["target1"]:
        return account, "매수가가 1차 익절가 위"
    if item["target1"] - price < min_reward_risk * (price - item["stop"]):
        return account, "손익비 1:1 미만(1차 익절가가 손절폭보다 가까움)"
    budget = min(account["initialCash"] / SLOTS * multiplier, account["cash"])
    shares = math.floor(budget / (price * (1 + FEE_RATE)))
    if shares < 1:
        return account, "현금 부족" if account["cash"] < price * (1 + FEE_RATE) else f"배정 금액(비중 ×{multiplier:g})으로 1주 미만"
    fee = shares * price * FEE_RATE
    trade = _trade(account, day, stamp, item["ticker"], "BUY", shares, price, fee, 0.0, "장 시작 매수" + (" (지연)" if late else "")
                   + (f" (비중 ×{multiplier:g})" if multiplier != 1 else ""))
    position = {"ticker": item["ticker"], "name": item["name"], "setup": item["setup"], "entryDate": day, "entryAt": iso(stamp),
                "entryPrice": round(price, 4), "shares": shares, "initialShares": shares, "cost": shares * price + fee,
                "stop": item["stop"], "stopBasis": item["stopBasis"], "atr": item["atr"],
                "target1": item["target1"] if exits.target1_scale == 1.0 else price + exits.target1_scale * (item["target1"] - price),
                "target2": item["target2"], "mddTarget": item.get("mddTarget"), "firstHit": False,
                "highestClose": None, "sessionsHeld": 0, "lastBarTs": int(stamp),
                "lastPrice": round(price, 4), "lastPriceAt": iso(stamp)}
    return ({**account, "cash": account["cash"] - shares * price - fee, "trades": [*account["trades"], trade],
             "positions": [*account["positions"], position]}, None)


def settle(account: dict, day: str, closes: dict[str, tuple[float, float]], exits: Exits = EXITS) -> dict:
    """Daily rules at the session's last price: trailing exit after the first point, holding limits."""

    for position in list(account["positions"]):
        if position["ticker"] not in closes:
            continue
        stamp, close = closes[position["ticker"]]
        held = position["sessionsHeld"] + 1
        highest = max(close, position["highestClose"] or close)
        position = {**position, "sessionsHeld": held, "highestClose": highest}
        account = {**account, "positions": _replace(account, position, position["ticker"])}
        reason = None
        if position["firstHit"] and close <= highest - exits.trail_atr * position["atr"]:
            reason = f"추적 손절(최고 종가 −{exits.trail_atr:g} ATR)"
        elif not position["firstHit"] and held >= exits.first_target_sessions:
            reason = f"{exits.first_target_sessions}거래일 1차 미도달"
        elif held >= MAX_HOLD_SESSIONS:
            reason = f"최대 보유 {MAX_HOLD_SESSIONS}거래일"
        if reason:
            account, _ = sell(account, position, day, stamp, position["shares"], close, reason)
    return account


def equity(account: dict, prices: dict[str, float]) -> float:
    return account["cash"] + sum(item["shares"] * prices.get(item["ticker"], item["entryPrice"]) for item in account["positions"])


# --------------------------------------------------------------------------------------------
# One run


@dataclass(frozen=True)
class Session:
    day: str
    open: datetime
    close: datetime


def session_of(day: str) -> Session:
    calendar = market_calendar(int(day[:4]))
    stamp = pd.Timestamp(day)
    return Session(day, calendar.session_open(stamp).to_pydatetime(), calendar.session_close(stamp).to_pydatetime())


def session_for(now: datetime) -> Session | None:
    """The XNYS session of the run's New York calendar day, if that day is a session."""

    local = now.astimezone(NEW_YORK).date()
    if not market_calendar(local.year).is_session(pd.Timestamp(local)):
        return None
    return session_of(local.isoformat())


def empty_record(day: str) -> dict:
    return {"schemaVersion": 1, "date": day, "planDate": None, "candidates": [], "trades": [],
            "stages": {"open": None, "checks": [], "close": None}, "bars": {}, "closed": False}


def regular(series: list[Bar], session: Session) -> list[Bar]:
    """Trading decisions use regular-session bars only (09:30–16:00 New York, early closes included)."""

    return [bar for bar in series if session.open.timestamp() <= bar[0] < session.close.timestamp()]


def _bars_for(tickers: list[str], session: Session, now: datetime, bars: BarLoader) -> dict[str, list[Bar]]:
    end = min(now, session.close + timedelta(minutes=5))
    return {ticker: regular(bars(ticker, session.open, end, session.open), session) for ticker in sorted(set(tickers))}


def open_session(account: dict, record: dict, session: Session, now: datetime, plan: dict | None,
                 loaded: dict[str, list[Bar]]) -> tuple[dict, dict]:
    stages = {**record["stages"], "open": iso(now.timestamp())}
    if plan is None:
        return account, {**record, "stages": stages, "candidates": [], "note": "이 거래일의 매매 리포트 후보가 없습니다."}
    late = now - session.open > OPEN_WINDOW
    multiplier = size_multiplier(plan) * size_boost(account)
    state = market_state(plan)
    notes = []
    for item in plan["candidates"]:
        if (rule := setup_skip(item, state)) is not None:
            notes.append({**item, "skipped": rule})
            continue
        series = [bar for bar in loaded.get(item["ticker"], []) if bar[0] <= now.timestamp()]
        if not series:
            notes.append({**item, "skipped": "가격 없음"})
            continue
        bar = series[-1] if late else series[0]
        account, skipped = buy(account, item, session.day, bar[0], bar[1], late, multiplier)
        notes.append({**item, "skipped": skipped})
    return account, {**record, "planDate": plan["displayDate"], "sizeMultiplier": multiplier, "phase": plan.get("phase"),
                     "candidates": notes, "stages": stages}


def check_bars(account: dict, session: Session, now: datetime, loaded: dict[str, list[Bar]], exits: Exits = EXITS) -> dict:
    """Every completed bar, in time order across tickers, after each position's last checked bar."""

    done = [(bar[0], ticker, bar) for ticker, series in loaded.items() for bar in series if bar[0] + BAR_SECONDS <= now.timestamp()]
    for _, ticker, bar in sorted(done, key=lambda row: (row[0], row[1])):
        account = apply_bar(account, ticker, bar, session.day, exits)
    return account


def close_session(account: dict, record: dict, session: Session, now: datetime, bars: BarLoader) -> tuple[dict, dict]:
    day = session.day
    traded = {item["ticker"] for item in account["trades"] if item["date"] == day}
    tickers = sorted(traded | {item["ticker"] for item in account["positions"]})
    # The chart keeps the extended-hours bars; the rules see the regular session only.
    chart = {ticker: bars(ticker, session.open - PREMARKET, min(now, session.close + timedelta(hours=4)), session.open) for ticker in tickers}
    loaded = {ticker: regular(series, session) for ticker, series in chart.items()}
    exits = phase_exits(record.get("phase"))
    account = check_bars(account, session, now, loaded, exits)
    closes = {ticker: (series[-1][0] + BAR_SECONDS, series[-1][4]) for ticker, series in loaded.items() if series}
    account = settle(account, day, closes, exits)
    prices = {ticker: close for ticker, (_, close) in closes.items()}
    value = equity(account, prices)
    day_trades = [item for item in account["trades"] if item["date"] == day]
    summary = {"date": day, "equity": round(value, 2), "cash": round(account["cash"], 2),
               "returnRate": value / account["initialCash"] - 1, "positions": len(account["positions"]),
               "buys": sum(item["side"] == "BUY" for item in day_trades), "sells": sum(item["side"] == "SELL" for item in day_trades),
               "realizedPnl": round(sum(item["realizedPnl"] for item in day_trades if item["side"] == "SELL"), 2)}
    account = {**account, "days": [*[item for item in account["days"] if item["date"] != day], summary]}
    record = {**record, "bars": chart, "sources": dict(getattr(bars, "used", {})), "trades": day_trades, "summary": summary, "closed": True,
              "positions": [{**item, "lastPrice": prices.get(item["ticker"])} for item in account["positions"]],
              "stages": {**record["stages"], "close": iso(now.timestamp())}}
    return account, record


def missed_sessions(account: dict, now: datetime, current: Session | None) -> list[str]:
    """XNYS sessions after the account's last recorded one that closed before ``now`` without any run."""

    if not account["sessions"]:
        return []
    last = pd.Timestamp(max(account["sessions"]))
    end = pd.Timestamp(now.astimezone(NEW_YORK).date())
    if end <= last:
        return []
    calendar = market_calendar(end.year)
    days = [stamp.strftime("%Y-%m-%d") for stamp in calendar.sessions_in_range(last + pd.Timedelta(days=1), end)]
    return [day for day in days if (current is None or day != current.day) and session_of(day).close <= now]


def run(account: dict | None, records: dict[str, dict], now: datetime, plans: PlanLoader, bars: BarLoader,
        start: str | None = None) -> tuple[dict | None, dict[str, dict]]:
    """Advance the account to ``now``; returns the account and the changed session records."""

    changed: dict[str, dict] = {}
    session = session_for(now)
    # Settle an earlier session that a missed run left open.
    for day in (account or {}).get("sessions", []):
        record = records.get(day)
        if record is not None and (session is None or day < session.day) and not record["closed"]:
            earlier = session_of(day)
            account, changed[day] = close_session(account, record, earlier, earlier.close + timedelta(minutes=30), bars)
    # Whole sessions with no run at all: no buys (the open price was not known in time), but held
    # positions still get that session's stop/take-profit checks and daily rules, in order.
    if account:
        for day in missed_sessions(account, now, session):
            missed = session_of(day)
            record = {**empty_record(day), "note": "이 거래일에는 실행이 없어 다음 실행에서 일괄 처리했습니다. 이날은 매수하지 않았습니다."}
            account = {**account, "sessions": [*account["sessions"], day]}
            account, changed[day] = close_session(account, record, missed, missed.close + timedelta(minutes=30), bars)
    if session is None or now < session.open:
        return account, changed
    account = account or new_account(start or session.day)
    if session.day < account["startDate"]:
        return account, changed
    record = records.get(session.day) or empty_record(session.day)
    if record["closed"]:
        return account, changed
    if session.day not in account["sessions"]:
        account = {**account, "sessions": [*account["sessions"], session.day]}
    if record["stages"]["open"] is None and now < session.close:
        plan = plans(session.day)
        tickers = [item["ticker"] for item in (plan or {}).get("candidates", [])]
        account, record = open_session(account, record, session, now, plan, _bars_for(tickers, session, now, bars))
    if now < session.close:
        loaded = _bars_for([item["ticker"] for item in account["positions"]], session, now, bars)
        account = check_bars(account, session, now, loaded, phase_exits(record.get("phase")))
        changed[session.day] = {**record, "trades": [item for item in account["trades"] if item["date"] == session.day],
                                "positions": account["positions"],
                                "stages": {**record["stages"], "checks": [*record["stages"]["checks"], iso(now.timestamp())]}}
        return account, changed
    if record["stages"]["open"] is None:
        record = {**record, "note": "장 중 실행이 없어 이 거래일에는 매수하지 않았습니다."}
    account, changed[session.day] = close_session(account, record, session, now, bars)
    return account, changed


# --------------------------------------------------------------------------------------------
# Strategy research (market_report_pipeline/swing_research.py)


def collect_research(store: ReportStore, account: dict | None, records: dict[str, dict], now: datetime,
                     plans: PlanLoader, bars: BarLoader | None = None,
                     extended: Callable | None = None) -> tuple[dict[str, dict], dict[str, str]]:
    """Research records for closed sessions that have none yet, and the extended-hours fill of saved
    ones once their post-market is over. A failure is reported and retried by the next run; it never
    stops the account from being published."""

    from . import swing_research as research  # imports this module, so not at the top

    if not account:
        return {}, {}
    closed = [day for day, record in records.items() if record.get("closed")]
    existing = set(store.keys(research.RESEARCH_PREFIX))
    collected: dict[str, dict] = {}
    status: dict[str, str] = {}
    extended = extended or (lambda ticker, start, end: fetch_bars(ticker, start, end, prepost=True))
    previous = None
    for day in sorted(closed):
        key = research.research_key(day)
        try:
            if key in existing:
                saved = store.load(key)
                filled = research.fill_extended(saved, extended, now) if saved else None
                if filled is not None:
                    collected[day], status[day] = filled, research.fill_status(filled)
                continue
            previous = previous or research.previous_record(existing, day, store.load)
            record = research.collect(day, plans(day), account, records[day], previous, bars or BarSource(), fetch_bars, now)
            record = research.fill_extended(record, extended, now) or record
        except Exception as error:  # noqa: BLE001 - reported below and retried by the next run
            LOGGER.exception("research for %s failed", day)
            status[day] = f"failed: {type(error).__name__}: {error}"[:300]
            continue
        collected[day], previous = record, record
        status[day] = f"{len(record['bars'])} tickers" + (f", {len(record['errors'])} errors" if record["errors"] else "")
    return collected, status


def with_idle_cash(account: dict | None) -> tuple[dict | None, bool]:
    """The account with its idle-cash comparison brought up to date, and whether that changed. A price
    failure is reported and retried by the next run; it never stops the account from being published."""

    from . import swing_idle_cash

    try:
        comparison = swing_idle_cash.refreshed(account) if account else None
    except Exception as error:  # noqa: BLE001 - reported here and retried by the next run
        LOGGER.exception("idle cash comparison failed")
        print(f"::warning title=swing idle cash::{type(error).__name__}: {error}"[:300])
        return account, False
    return (account, False) if comparison is None else ({**account, "idleCash": comparison}, True)


def _memo(load: PlanLoader) -> PlanLoader:
    cache: dict[str, dict | None] = {}
    return lambda day: cache[day] if day in cache else cache.setdefault(day, load(day))


# --------------------------------------------------------------------------------------------
# Command


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Advance the swing mock account to now.")
    parser.add_argument("--now", help="ISO instant to run as (testing and replays); default: the current time")
    parser.add_argument("--start", help="first session of a new account; default: the first session it runs in")
    parser.add_argument("--dry-run", action="store_true", help="print the result without publishing")
    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    now = datetime.fromisoformat(args.now.replace("Z", "+00:00")) if args.now else utc_now()
    if now.tzinfo is None:
        raise SystemExit("--now needs a timezone offset")
    store = ReportStore.from_environment("swing")
    morning = ReportStore.from_environment("morning")
    account = store.load(INDEX_KEY)
    records = {day: store.load(session_key(day)) or empty_record(day) for day in (account or {}).get("sessions", [])[-3:]}
    plans = _memo(lambda day: load_plan(morning, day))
    account, changed = run(account, records, now, plans, BarSource(), args.start)
    research, research_status = collect_research(store, account, {**records, **changed}, now, plans)
    for day, text in research_status.items():
        if text.startswith("failed"):
            print(f"::warning title=swing research {day}::{text}")
    account, cash_changed = with_idle_cash(account)
    if not changed and not research and not cash_changed:
        print(json.dumps({"status": "idle", "now": now.isoformat()}))
        return 0
    if args.dry_run:
        print(json.dumps({"account": account, "sessions": changed, "research": research_status}, ensure_ascii=False, indent=2, default=str))
        return 0
    from .swing_research import research_key

    for day, record in changed.items():
        store.stage(session_key(day), record)
    for day, record in research.items():
        store.stage(research_key(day), record)
    if changed:
        store.stage(INDEX_KEY, {**account, "updatedAt": now.isoformat()})
    elif cash_changed:
        store.stage(INDEX_KEY, account)
    if not changed and not research:
        store.commit()
        print(json.dumps({"status": "published", "idleCash": account["idleCash"]["days"][-1]}))
        return 0
    if changed:
        latest = max(changed)
        stage = "close" if changed[latest]["closed"] else "check"
    else:
        latest, stage = max(research), "research"
    store.commit(job_date=latest, details={"stage": stage})
    print(json.dumps({"status": "published", "sessions": sorted(changed), "trades": len(account["trades"]), "research": research_status},
                     ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

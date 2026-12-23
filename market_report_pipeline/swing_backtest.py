"""Daily-bar backtest of the swing mock account over past market-report bundles (read only).

Why: the live research records grow by one session a day, so rule changes would wait weeks for a
sample. The market reports have carried trade levels since about 2026-10, across several market
states, so their swing plans can be replayed now.

What it does:

* copies the published market-report bundles from R2 (``--download``) and turns every bundle into
  the account's own swing plan with scripts/swing/swingPlanBatch.ts (same code as the account);
* loads daily bars for every candidate and SPY from Meritz quotes (read-only /market/ path), from
  Yahoo when Meritz fails, and from the last cached copy when both fail;
* runs the account's own rule functions (``swing_account.buy`` / ``apply_bar`` / ``settle``) on
  those daily bars, once per variant, and writes a comparison report.

Daily bars cannot tell what happened first inside a day: the entry is the open, the day's range is
then checked with the stop first (as the account does when one bar hits both), so a day that hit
the target before the stop counts as a loss. Results are therefore a conservative approximation.
Nothing here writes to R2, the account or any report; dates are the bundles' own tradeDate and
the XNYS sessions of SPY's daily bars (New York dates), with no conversion of the project's dates.

  uv run --with-requirements requirements-market-report.txt python -m market_report_pipeline.swing_backtest --download
"""

from __future__ import annotations

import argparse
import csv
import json
import logging
import math
import os
import shutil
import statistics
import subprocess
import time
from dataclasses import dataclass, replace, fields
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import requests

from . import meritz_quotes
from . import swing_account as swing
from . import swing_groups
from .swing_picks import picked
from .swing_analysis import load_records, mirror, r2_reader
from .support import YAHOO_CHART_FALLBACK_URL, YAHOO_CHART_URL, yahoo_symbol

PROJECT_ROOT = Path(__file__).resolve().parents[1]
CACHE_DIR = PROJECT_ROOT / "data" / "cache" / "swing-backtest"
OUTPUT_DIR = PROJECT_ROOT / "data" / "results" / "swing-backtest"
#: The account's session records (swing_analysis --download), whose 5-minute bars fix the newest daily bar.
RESEARCH_DIR = PROJECT_ROOT / "data" / "cache" / "swing-research"
NEW_YORK = ZoneInfo("America/New_York")
BENCHMARK = "SPY"
LOGGER = logging.getLogger(__name__)
#: The backtest window: this many years back from the newest plan's tradeDate (user, 2026-12-16).
BACKTEST_YEARS = 5
#: Market reports carry swing trade levels from this tradeDate on; nothing earlier can be replayed,
#: so until the window reaches back this far it starts here.
DATA_START = "2026-10-01"
#: The live account's first session, used when no session records are given. The window is split
#: here: before it the validation period (검증기간, daily bars only), from it the live period
#: (실증기간, judged first by swing_replay on the account's own 5-minute records).
ACCOUNT_START = "2026-12-07"
#: The trading page calls ×0.25 "방어" (see tradingRules.sizeGuide).
DEFENSIVE_MULTIPLIER = 0.25

Bar = list  # [ts, open, high, low, close]


@dataclass(frozen=True)
class Variant:
    name: str
    #: 0 (the account's value) turns the check off: the first point is always above the price when buying.
    min_reward_risk: float = swing.MIN_REWARD_RISK
    #: Slot × the report's size multiplier; False buys full slots.
    sized: bool = True
    #: The account's size boost (swing_account.size_boost, adopted 2026-12-22): ×1.5 while the latest
    #: 20 closed positions have a profit factor of 1.2 or more, until it falls below 1.0.
    size_boost: bool = True
    skip_defensive: bool = False
    one_per_group: bool = False
    skip_event_days: bool = False
    #: Hypothesis H-10: no new buy while this many positions are open (0 = off).
    max_positions: int = 0
    #: Hypothesis H-11: extra factor on the slot when the report's size guide is defensive (×0.25).
    defensive_factor: float = 1.0
    #: Hypothesis H-22: instead of the report's size guide, ×1 on every day except when the report's state is
    #: 하락 추세, which buys this multiplier (0 = off, the report's guide).
    downtrend_size: float = 0.0
    #: Hypothesis H-12: sell at the close once held this many sessions below the entry price without the first point (0 = off).
    time_stop_sessions: int = 0
    #: Hypotheses H-08/H-17: no buy of this setup, in these market states ((), with a setup = every state).
    skip_setup: str = swing.SKIP_SETUP
    skip_setup_states: tuple[str, ...] = swing.SKIP_SETUP_STATES
    #: Hypothesis H-18: a 돌파 candidate's stop is the entry price − this many ATR instead of the pre-breakout high (0 = off).
    breakout_atr_stop: float = 0.0
    #: Hypothesis H-19: once equity is this far below its peak (the starting cash at first), no new buy for
    #: ``pause_sessions`` sessions; the peak then restarts from the equity of that day (0 = off).
    pause_drawdown: float = 0.0
    pause_sessions: int = 5
    #: A rule history instead of fixed switches: (first tradeDate, rules) oldest first, the first one
    #: starting at "". Each session runs the latest rules that have started (see rules_on).
    phases: tuple[tuple[str, "Variant"], ...] = ()
    #: Which candidates to buy: "" = the report's priority candidates (the account), or an order from
    #: swing_picks.ORDERS applied to every candidate of the report (stock-selection review, 2026-12-17).
    pick: str = ""
    #: Take-profit rules (swing_account.Exits; the default is the account's). Tried in the exit
    #: comparison (EXIT_CHOICES, swing_exits) and, once a hypothesis, as a Variant row here.
    exits: swing.Exits = swing.EXITS
    #: Four-phase method (2026-12-23): each session takes its exits from its plan's phase
    #: (swing_account.phase_exits) instead of ``exits``.
    phase_exits: bool = False


#: Rule sets the live account has run, oldest first.
FULL_SLOTS = Variant("비중 없음(12/08까지)", sized=False, skip_setup="", size_boost=False)
#: The size guide alone (12/09-12/15 of the first account); kept for tests and re-tests, not a row.
SIZED = Variant("비중만(12/09~12/15)", skip_setup="", size_boost=False)
#: The rules before the four-phase method (the account ran them to 2026-12-22): the report's priority
#: candidates, its size guide, no 돌파 buy in 하락 추세 and the size boost.
PREVIOUS_RULES = Variant("이전 계좌(리포트 후보 + 비중 + 하락 추세 돌파 제외 + 손익비 비중 확대)")  # 사용자 결정 2026-12-22
#: The four-phase method (사용자 결정 2026-12-23, market_phase.py): the plan's candidates and size come from
#: the day's phase (the trading page's swingPlan reads the report's marketPhase), and a 추세 상승 session sells
#: the rest of a position only at the trailing exit (swing_account.PHASE_EXITS). The H-08 skip and the size
#: boost stay.
CURRENT_RULES = Variant("현재 계좌(4국면: 국면별 후보·비중·매도)", phase_exits=True)
#: The live account's rule history: the first tradeDate of each rule set. On 2026-12-23, at the user's
#: request, the account was rebuilt under CURRENT_RULES from its first session (swing_rebuild.py); the
#: account before that stays in the release named by the account's ``rebuilt.fromReleaseId``.
ACCOUNT_HISTORY = (("", CURRENT_RULES),)

#: The rows every report compares, kept to a fixed size so years of use do not grow it:
#: * the unsized base (FULL_SLOTS, sections 2/4/6/7 split its trades),
#: * the previous rules (one row: what the account would do had the last change not been made),
#: * the current rules (CURRENT),
#: * at most 3 hypotheses under watch (보류 in the pinned '스윙 가설 장부' issue),
#: * the account's own rule history (its replay must match the live account).
#: On an adoption: the new rule set becomes CURRENT_RULES, the old one the previous-rules row (the row
#: before it goes unless it is the base), and ACCOUNT_HISTORY gets one more phase. Rejected (기각)
#: hypotheses leave this list; their switches stay, so a re-test on new evidence is one line here.
#: The hypotheses were rebased on the four-phase rules on 2026-12-23.
VARIANTS = (
    FULL_SLOTS,
    PREVIOUS_RULES,
    CURRENT_RULES,
    replace(CURRENT_RULES, name="현재 + 동시 보유 최대 6종목", max_positions=6),  # H-10, 보류
    replace(CURRENT_RULES, name="현재 + 모든 국면 추적 매도 −4 ATR", phase_exits=False, exits=swing.Exits(trail_atr=4.0)),  # H-21, 보류
    replace(CURRENT_RULES, name="현재 + 비중은 하락 추세만 ×0.5", downtrend_size=0.5),  # H-22, 보류 (2026-12-22 사용자 요청)
    Variant("실제 계좌 이력", phases=ACCOUNT_HISTORY),
)
#: The most hypothesis rows VARIANTS may hold (see above).
MAX_HYPOTHESES = 3

#: A candidate's daily bars stop changing what a simulation can see this many plans after its last
#: candidacy (MAX_HOLD_SESSIONS plus a margin for sessions without a plan).
ACTIVE_PLANS = swing.MAX_HOLD_SESSIONS + 5
#: Other numbers of top groups the selection review draws candidates from (the page uses 3).
GROUP_COUNTS = (2, 4, 5)

#: Goals the reviewer judges a rule by (see the pinned '스윙 가설 장부' issue): the trade expectancy
#: stays above zero, the latest trades keep a profit factor of at least this, and equity stays above the start.
GOAL_RECENT_TRADES = 30
GOAL_PROFIT_FACTOR = 1.2


CURRENT = CURRENT_RULES.name


@dataclass(frozen=True)
class RoundTrip:
    variant: str
    ticker: str
    entry_date: str
    exit_date: str | None
    state: str
    setup: str
    group: str
    ret: float
    finished: bool
    reasons: str
    #: (first point − entry) / (entry − stop) at the entry, and the report's size guide that day.
    reward_risk: float | None = None
    size_guide: float | None = None


# --------------------------------------------------------------------------------------------
# Simulation (pure apart from the dicts it builds)


def _held_groups(account: dict, groups: dict[str, str]) -> set[str]:
    return {groups.get(position["ticker"], position["ticker"]) for position in account["positions"]}


def rules_on(variant: Variant, day: str) -> Variant:
    """The rules a variant runs on ``day``: its own switches, or the latest phase of its history that has started."""

    if not variant.phases:
        return variant
    return next(rules for start, rules in reversed(variant.phases) if day >= start)


def day_exits(variant: Variant, day: str, plan: dict | None) -> swing.Exits:
    """The take-profit rules a variant runs on ``day``: the plan's phase rules under the four-phase method."""

    rules = rules_on(variant, day)
    return swing.phase_exits((plan or {}).get("phase")) if rules.phase_exits else rules.exits


def _open(account: dict, plan: dict, day: str, bars: dict[str, dict[str, Bar]], variant: Variant,
          groups: dict[str, str], entries: dict[tuple[str, str], dict]) -> dict:
    variant = rules_on(variant, plan["tradeDate"])
    market = (plan.get("research") or {}).get("market") or {}
    multiplier = swing.size_multiplier(plan) if variant.sized else 1.0
    if variant.downtrend_size:
        multiplier = variant.downtrend_size if market.get("state") == "하락 추세" else 1.0
    if variant.size_boost:
        multiplier *= swing.size_boost(account)
    if plan.get("sizeMultiplier") is not None and plan["sizeMultiplier"] <= DEFENSIVE_MULTIPLIER:
        multiplier *= variant.defensive_factor
    if variant.skip_defensive and plan.get("sizeMultiplier") is not None and plan["sizeMultiplier"] <= DEFENSIVE_MULTIPLIER:
        return account
    if variant.skip_event_days and market.get("eventGate"):
        return account
    state = market.get("state") or "—"
    group_of = {row["ticker"]: row.get("group") or row["ticker"] for row in (plan.get("research") or {}).get("universe") or []}
    for item in picked(plan, variant.pick):
        bar = bars.get(item["ticker"], {}).get(day)
        if bar is None:
            continue
        if _skips_setup(variant, item, state):
            continue
        if variant.breakout_atr_stop and item["setup"] == "돌파":
            item = {**item, "stop": bar[1] - variant.breakout_atr_stop * item["atr"], "stopBasis": f"ATR {variant.breakout_atr_stop:g}배"}
        group = group_of.get(item["ticker"], item["ticker"])
        if variant.max_positions and len(account["positions"]) >= variant.max_positions:
            break
        if variant.one_per_group and group in _held_groups(account, groups):
            continue
        # One second before the day bar, so apply_bar checks that day's range after the entry.
        account, skipped = swing.buy(account, item, day, bar[0] - 1, bar[1], False, multiplier, variant.min_reward_risk,
                                     variant.exits)
        if skipped is None:
            groups[item["ticker"]] = group
            risk = bar[1] - item["stop"]
            entries[(item["ticker"], day)] = {"state": state, "setup": item["setup"], "group": group,
                                              "reward_risk": (item["target1"] - bar[1]) / risk if risk > 0 else None,
                                              "size_guide": plan.get("sizeMultiplier")}
    return account


def _skips_setup(variant: Variant, item: dict, state: str) -> bool:
    return bool(variant.skip_setup) and item["setup"] == variant.skip_setup and (
        not variant.skip_setup_states or state in variant.skip_setup_states)


def _guard(variant: Variant, peak: float, paused: int, value: float) -> tuple[float, int]:
    """H-19's pause after the day's close: (peak, sessions still paused)."""

    if not variant.pause_drawdown:
        return peak, 0
    if paused:
        return (value, 0) if paused == 1 else (peak, paused - 1)
    peak = max(peak, value)
    return peak, variant.pause_sessions if value < peak * (1 - variant.pause_drawdown) else 0


def time_stop(variant: Variant, account: dict, day: str, closes: dict[str, tuple[float, float]]) -> dict:
    """H-12's exit at the close, after the account's daily rules (off when time_stop_sessions is 0)."""

    if not variant.time_stop_sessions:
        return account
    for position in list(account["positions"]):
        if (not position["firstHit"] and position["sessionsHeld"] >= variant.time_stop_sessions
                and position["lastPrice"] < position["entryPrice"] and position["ticker"] in closes):
            stamp, close = closes[position["ticker"]]
            account, _ = swing.sell(account, position, day, stamp, position["shares"], close,
                                    f"{variant.time_stop_sessions}거래일 손실 정체")
    return account


def simulate(variant: Variant, plans: list[dict], bars: dict[str, dict[str, Bar]], days: list[str]
             ) -> tuple[dict, list[tuple[str, float, float]], dict[tuple[str, str], dict]]:
    """The account run day by day: (account, [(day, equity, invested)], entry notes by (ticker, day))."""

    by_day = {plan["tradeDate"]: plan for plan in plans}
    account = swing.new_account(days[0])
    groups: dict[str, str] = {}
    entries: dict[tuple[str, str], dict] = {}
    curve = []
    peak, paused = swing.INITIAL_CASH, 0
    for day in days:
        if day in by_day and not paused:
            account = _open(account, by_day[day], day, bars, variant, groups, entries)
        exits = day_exits(variant, day, by_day.get(day))
        for position in list(account["positions"]):
            bar = bars.get(position["ticker"], {}).get(day)
            if bar is not None:
                account = swing.apply_bar(account, position["ticker"], bar, day, exits)
        closes = {p["ticker"]: (bars[p["ticker"]][day][0], bars[p["ticker"]][day][4])
                  for p in account["positions"] if day in bars.get(p["ticker"], {})}
        account = swing.settle(account, day, closes, exits)
        account = time_stop(rules_on(variant, day), account, day, closes)
        invested = sum(p["shares"] * p["lastPrice"] for p in account["positions"])
        curve.append((day, account["cash"] + invested, invested))
        peak, paused = _guard(rules_on(variant, day), peak, paused, curve[-1][1])
    return account, curve, entries


def round_trips(variant: Variant, account: dict, entries: dict[tuple[str, str], dict]) -> list[RoundTrip]:
    """Each buy to its last sell; positions still open are valued at their last price less the sell fee."""

    open_lots: dict[str, dict] = {}
    trips = []

    def close(lot: dict, exit_date: str | None, value: float, finished: bool) -> None:
        note = entries.get((lot["ticker"], lot["date"]), {})
        trips.append(RoundTrip(variant.name, lot["ticker"], lot["date"], exit_date, note.get("state", "—"),
                               note.get("setup", "—"), note.get("group", "—"), value / lot["cost"] - 1, finished,
                               " / ".join(lot["reasons"]), note.get("reward_risk"), note.get("size_guide")))

    for trade in account["trades"]:
        ticker = trade["ticker"]
        if trade["side"] == "BUY":
            open_lots[ticker] = {"ticker": ticker, "date": trade["date"], "cost": trade["shares"] * trade["price"] + trade["fee"],
                                 "proceeds": 0.0, "shares": trade["shares"], "reasons": []}
            continue
        lot = open_lots[ticker]
        lot["proceeds"] += trade["shares"] * trade["price"] - trade["fee"]
        lot["shares"] -= trade["shares"]
        lot["reasons"].append(trade["reason"])
        if lot["shares"] == 0:
            close(lot, trade["date"], lot["proceeds"], True)
            del open_lots[ticker]
    for position in account["positions"]:
        lot = open_lots.get(position["ticker"])
        if lot:
            value = lot["proceeds"] + position["shares"] * position["lastPrice"] * (1 - swing.FEE_RATE)
            close({**lot, "reasons": [*lot["reasons"], "보유 중"]}, None, value, False)
    return trips


def max_drawdown(values: list[float]) -> float:
    peak, worst = -math.inf, 0.0
    for value in values:
        peak = max(peak, value)
        worst = min(worst, value / peak - 1)
    return worst


def summarize(trips: list[RoundTrip]) -> dict:
    returns = [trip.ret for trip in trips]
    gains = sum(r for r in returns if r > 0)
    losses = -sum(r for r in returns if r < 0)
    return {"count": len(trips), "finished": sum(t.finished for t in trips),
            "win": sum(r > 0 for r in returns) / len(returns) if returns else None,
            "mean": statistics.fmean(returns) if returns else None,
            "median": statistics.median(returns) if returns else None,
            "pf": gains / losses if losses else None}


# --------------------------------------------------------------------------------------------
# Report


def _pct(value: float | None) -> str:
    return "—" if value is None else f"{value * 100:+.2f}%"


def _num(value: float | None) -> str:
    return "—" if value is None else f"{value:.2f}"


def _trip_table(groups: dict[str, list[RoundTrip]]) -> list[str]:
    lines = ["| 구분 | 거래 | 종료 | 승률 | 평균 | 중앙값 | 손익비(PF) |", "|---|---:|---:|---:|---:|---:|---:|"]
    for name, trips in groups.items():
        s = summarize(trips)
        win = "—" if s["win"] is None else f"{s['win'] * 100:.0f}%"
        lines.append(f"| {name} | {s['count']} | {s['finished']} | {win} | {_pct(s['mean'])} | {_pct(s['median'])} | {_num(s['pf'])} |")
    return lines


def _by(trips: list[RoundTrip], key) -> dict[str, list[RoundTrip]]:
    out: dict[str, list[RoundTrip]] = {}
    for trip in trips:
        out.setdefault(key(trip), []).append(trip)
    return dict(sorted(out.items(), key=lambda item: -len(item[1])))


def _reward_risk_band(trip: RoundTrip) -> str:
    if trip.reward_risk is None:
        return "—"
    if trip.reward_risk < 0.5:
        return "손익비 0.5 미만"
    return "손익비 0.5~1" if trip.reward_risk < 1 else "손익비 1 이상"


def _by_plan_state(plans: list[dict]) -> dict[str, int]:
    counts: dict[str, int] = {}
    for plan in plans:
        state = ((plan.get("research") or {}).get("market") or {}).get("state") or "—"
        counts[state] = counts.get(state, 0) + 1
    return dict(sorted(counts.items(), key=lambda item: -item[1]))


def _monthly(results) -> list[str]:
    months = sorted({day[:7] for _, curve, _ in results for day, _, _ in curve})
    lines = ["| 규칙 | " + " | ".join(months) + " |", "|---|" + "---:|" * len(months)]
    for variant, curve, _ in results:
        cells, previous = [], swing.INITIAL_CASH
        for month in months:
            values = [value for day, value, _ in curve if day[:7] == month]
            cells.append(_pct(values[-1] / previous - 1) if values else "—")
            previous = values[-1] if values else previous
        lines.append(f"| {variant.name} | " + " | ".join(cells) + " |")
    return lines


def _cell(trips: list[RoundTrip]) -> str:
    s = summarize(trips)
    return f"{_pct(s['mean'])} / {_num(s['pf'])} ({s['count']})"


def goals(results) -> list[str]:
    """Each rule against the goals: expectancy above zero, the latest trades' PF, equity above the start."""

    lines = [f"| 규칙 | 거래당 기대값 | 최근 {GOAL_RECENT_TRADES}거래 PF | 원금 대비 | 목표 충족 |", "|---|---:|---:|---:|---|"]
    for variant, curve, trips in results:
        s, recent = summarize(trips), summarize(sorted(trips, key=lambda t: t.entry_date)[-GOAL_RECENT_TRADES:])
        change = curve[-1][1] / swing.INITIAL_CASH - 1
        met = (s["mean"] or 0) > 0 and (recent["pf"] or 0) >= GOAL_PROFIT_FACTOR and change > 0
        lines.append(f"| {variant.name} | {_pct(s['mean'])} | {_num(recent['pf'])} | {_pct(change)} | {'충족' if met else '미달'} |")
    return lines


def years_before(day: str, years: int) -> str:
    """The same calendar day ``years`` earlier (29 February becomes the 28th)."""

    value = datetime.fromisoformat(day).date()
    try:
        return value.replace(year=value.year - years).isoformat()
    except ValueError:
        return value.replace(year=value.year - years, day=28).isoformat()


def window_start(latest: str) -> str:
    """First tradeDate of the backtest: BACKTEST_YEARS before the newest plan's, never before DATA_START."""

    return max(years_before(latest, BACKTEST_YEARS), DATA_START)


def _verdict(rule: tuple[float, ...], current: tuple[float, ...]) -> str:
    """A rule is a candidate only when it is no worse in either period and better in at least one."""

    better = [x > y for x, y in zip(rule, current)]
    worse = [x < y for x, y in zip(rule, current)]
    if any(better) and not any(worse):
        return "두 기간 모두 같거나 나음(채택 후보)" if len(rule) > 1 else "나음(한 기간뿐)"
    if len(rule) == 1:
        return "못함(한 기간뿐)" if any(worse) else "같음(한 기간뿐)"
    return "한 기간만 나음" if any(better) else "두 기간 모두 못함" if all(worse) else "나은 기간 없음"


def _run_span(variant: Variant, plans: list[dict], bars: dict[str, dict[str, Bar]], span: list[str]
              ) -> tuple[float, list[RoundTrip]] | None:
    """The rule run fresh ($10,000, no positions) over ``span``; None when the span has no plan."""

    span_plans = [plan for plan in plans if span and span[0] <= plan["tradeDate"] <= span[-1]]
    if not span_plans:
        return None
    account, curve, entries = simulate(variant, span_plans, bars, span)
    return curve[-1][1] / swing.INITIAL_CASH - 1, round_trips(variant, account, entries)


def periods(plans: list[dict], bars: dict[str, dict[str, Bar]], days: list[str], account_start: str) -> list[str]:
    """Each rule over the validation period (before the account started) and the live period (from its
    first session), each run fresh, and whether it beats the current rules in both. A rule found on
    the past and confirmed on what the account then traded is less likely to be luck."""

    spans = [("검증기간", [day for day in days if day < account_start]), ("실증기간", [day for day in days if day >= account_start])]
    names = ", ".join(f"{label} {span[0]} ~ {span[-1]} ({len(span)}거래일)" if span else f"{label} 없음" for label, span in spans)
    lines = [f"- {names}. 계좌 시작일({account_start}) 기준으로 나눴고, 기간마다 $10,000에서 새로 시작합니다. "
             "실증기간의 기준은 이슈 맨 위 기록 재현(5분봉)이고 여기는 같은 기간의 일봉 근사입니다. 칸: 수익률, 거래당 평균 / PF (거래 수)", "",
             "| 규칙 | 검증기간 수익률 | 검증기간 거래 | 실증기간 수익률 | 실증기간 거래 | 현재 계좌보다 |", "|---|---:|---:|---:|---:|---|"]
    runs = {variant.name: [_run_span(variant, plans, bars, span) for _, span in spans] for variant in VARIANTS}
    base = runs[CURRENT]
    for variant in VARIANTS:
        cells = runs[variant.name]
        shown = [f"{_pct(cell[0])} | {_cell(cell[1])}" if cell else "— | —" for cell in cells]
        pairs = [(cell[0], ref[0]) for cell, ref in zip(cells, base) if cell and ref]
        verdict = "—" if variant.name == CURRENT or not pairs else _verdict(tuple(a for a, _ in pairs), tuple(b for _, b in pairs))
        lines.append(f"| {variant.name} | {shown[0]} | {shown[1]} | {verdict} |")
    return lines


def _account_equity(record: dict) -> float | None:
    value = ((record.get("account") or {}).get("summary") or {}).get("equity")
    return float(value) if isinstance(value, (int, float)) else None


def current_period(records: list[dict], plans: list[dict], bars: dict[str, dict[str, Bar]], days: list[str]) -> list[str]:
    """Every rule run from the live account's first session, beside the account itself.

    Why: the question each day is whether the rules do better now, over the stretch the account has
    actually traded; the long backtest below answers a different question (would they have held up before)."""

    if not records:
        return []
    start, last = records[0]["date"], records[-1]
    period_days = [day for day in days if day >= start]
    period_plans = [plan for plan in plans if plan["tradeDate"] >= start]
    if not period_days or not period_plans:
        return []
    actual = _account_equity(last)
    actual_return = None if actual is None else actual / swing.INITIAL_CASH - 1
    lines = ["", f"## 0. 실증기간 일봉 근사 ({start} 계좌 시작 ~ {period_days[-1]}, {len(period_days)}거래일)", "",
             "같은 기간을 각 규칙으로 처음부터 다시 돌린 일봉 결과입니다. 판단 기준은 이슈 맨 위 기록 재현(5분봉)입니다.", "",
             "| 규칙 | 수익률 | 최대 낙폭 | 매수 | 승률 | 손익비(PF) | 실제 계좌보다 |", "|---|---:|---:|---:|---:|---:|---:|"]
    if actual_return is not None:
        lines.append(f"| **실제 계좌** ({last['date']} 기록) | {_pct(actual_return)} | — | — | — | — | — |")
    for variant in VARIANTS:
        account, curve, entries = simulate(variant, period_plans, bars, period_days)
        equity = [value for _, value, _ in curve]
        s = summarize(round_trips(variant, account, entries))
        change = equity[-1] / swing.INITIAL_CASH - 1
        win = "—" if s["win"] is None else f"{s['win'] * 100:.0f}%"
        gap = "—" if actual_return is None else f"{(change - actual_return) * 100:+.2f}%p"
        lines.append(f"| {variant.name} | {_pct(change)} | {_pct(max_drawdown(equity))} | {s['count']} | {win} | {_num(s['pf'])} | {gap} |")
    return lines


def source_counts(sources: dict[str, str]) -> str:
    counts: dict[str, int] = {}
    for source in sources.values():
        counts[source] = counts.get(source, 0) + 1
    return ", ".join(f"{name} {count}" for name, count in sorted(counts.items()))


def report(results: list[tuple[Variant, list[tuple[str, float, float]], list[RoundTrip]]],
           plans: list[dict], days: list[str], bars: dict[str, dict[str, Bar]],
           sources: dict[str, str] | None = None, notes: tuple[str, ...] = (), current_period: tuple[str, ...] = (),
           split: tuple[str, ...] = ()) -> str:
    spy = bars[BENCHMARK]
    spy_curve = [spy[day][4] for day in days if day in spy]
    spy_return = spy[days[-1]][4] / spy[days[0]][1] - 1
    states = _by_plan_state(plans)
    lines = [
        "# 스윙 전략 백테스트 (일봉)", "",
        f"- 기간: {days[0]} ~ {days[-1]} ({len(days)}거래일), 매매 리포트 {len(plans)}개. 최근 {BACKTEST_YEARS}년 창"
        f"(최근일 {days[-1]}의 {BACKTEST_YEARS}년 전부터, 손절·익절가가 있는 리포트는 {DATA_START}부터)",
        f"- 리포트의 시장 상태(리포트 수): {', '.join(f'{name} {count}' for name, count in states.items())}",
        "- 계좌와 같은 규칙 함수(시작금 $10,000, 종목당 $2,000 × 비중, 수수료 편도 0.1%, 정수 주식)를 일봉에 적용했습니다.",
        "- 일봉은 하루 안의 순서를 모르므로 시가 매수 뒤 손절을 먼저 확인합니다. 같은 날 익절가에 먼저 닿았어도 손절로 계산하는 보수적 근사입니다.",
        f"- 비교 기준: SPY를 첫날 시가에 사서 보유 {_pct(spy_return)} (종가 기준 최대 낙폭 {_pct(max_drawdown(spy_curve))})",
        *([f"- 일봉 출처(종목 수): {source_counts(sources)}"] if sources else []),
        *(f"- {note}" for note in notes),
        *current_period,
        "", f"## 1. 계좌 결과 (전체 창: 최근 {BACKTEST_YEARS}년 중 데이터가 있는 기간)", "",
        "| 규칙 | 최종 자산 | 수익률 | 최대 낙폭 | 평균 투자 비중 | 매수 | 승률 | 거래당 평균 | 손익비(PF) |",
        "|---|---:|---:|---:|---:|---:|---:|---:|---:|",
    ]
    for variant, curve, trips in results:
        equity = [value for _, value, _ in curve]
        exposure = statistics.fmean(invested / value for _, value, invested in curve) if curve else 0
        s = summarize(trips)
        win = "—" if s["win"] is None else f"{s['win'] * 100:.0f}%"
        lines.append(f"| {variant.name} | ${equity[-1]:,.2f} | {_pct(equity[-1] / swing.INITIAL_CASH - 1)} | "
                     f"{_pct(max_drawdown(equity))} | {exposure * 100:.0f}% | {s['count']} | {win} | {_pct(s['mean'])} | {_num(s['pf'])} |")
    base = next(trips for variant, _, trips in results if variant.name == VARIANTS[0].name)
    current = next(trips for variant, _, trips in results if variant.name == CURRENT)
    lines += ["", "## 2. 시장 상태별 거래 (비중 없음 규칙, 매수일 리포트의 상태)", "", *_trip_table(_by(base, lambda t: t.state)),
              "", "## 3. 시장 상태별 거래 (현재 계좌)", "", *_trip_table(_by(current, lambda t: t.state)),
              "", "## 4. 셋업별 거래 (비중 없음 규칙)", "", *_trip_table(_by(base, lambda t: t.setup)),
              "", "## 5. 셋업별 거래 (현재 계좌)", "", *_trip_table(_by(current, lambda t: t.setup)),
              "", "## 6. 비중 없음 규칙 거래를 매수 시점 손익비로 나눔 (같은 거래끼리 비교)", "",
              *_trip_table(_by(base, _reward_risk_band)),
              "", "## 7. 비중 없음 규칙 거래를 그날 리포트 비중으로 나눔", "",
              *_trip_table(_by(base, lambda t: "—" if t.size_guide is None else f"×{t.size_guide:g}")),
              "", "## 8. 월별 계좌 수익률", "", *_monthly(results),
              "", f"## 9. 목표 지표 (기대값 > 0, 최근 {GOAL_RECENT_TRADES}거래 PF ≥ {GOAL_PROFIT_FACTOR:g}, 원금 위)", "", *goals(results),
              "", "## 10. 검증기간 · 실증기간 (계좌 시작일 기준: 과거에서 나은 규칙이 계좌가 거래한 기간에서도 나은가)", "",
              *(split or ["- 기간을 나눌 데이터가 없습니다."])]
    return "\n".join(lines) + "\n"


# --------------------------------------------------------------------------------------------
# Data


def _npx() -> str:
    npx = shutil.which("npx") or shutil.which("npx.cmd")
    if npx is None:
        raise SystemExit("npx not found")
    return npx


def download_bundles(folder: Path, bucket: str, start: str) -> int:
    """Copy the published market-report bundles from ``start`` (their display date) on; read only."""

    def accept(logical: str) -> bool:
        name = Path(logical).name
        return logical.startswith("market-reports/20") and name.endswith(".json") and name[:10] >= start

    return mirror(folder, r2_reader(bucket), "morning", accept)


def build_plans(folder: Path, target: Path, group_ranks: int | None = None) -> list[dict]:
    """Plans from every bundle; ``group_ranks`` draws candidates from that many top groups (review only)."""

    extra = [] if group_ranks is None else [str(group_ranks)]
    subprocess.run([_npx(), "vite-node", "scripts/swing/swingPlanBatch.ts", "--", str(folder), str(target), *extra],
                   check=True, cwd=PROJECT_ROOT)
    return json.loads(target.read_text(encoding="utf-8"))


def group_plans_path(folder: Path, count: int) -> Path:
    return folder / f"plans-groups-{count}.json"


def selection_inputs(folder: Path, bundles: Path, reuse: bool) -> tuple[list[dict], dict[int, list[dict]]]:
    """The group data and the plans drawn from other numbers of top groups (GROUP_COUNTS) that the
    selection review reads; built from the bundles, or read back as kept when reusing the plans."""

    if not reuse and bundles.is_dir():
        swing_groups.save(swing_groups.extract(bundles), folder)
        for count in GROUP_COUNTS:
            build_plans(bundles, group_plans_path(folder, count), count)
    others = {count: json.loads(group_plans_path(folder, count).read_text(encoding="utf-8"))
              for count in GROUP_COUNTS if group_plans_path(folder, count).exists()}
    return swing_groups.load(folder), others


def tickers_by_day(plans: list[dict], others: dict[int, list[dict]], groups: list[dict]) -> list[dict]:
    """Every ticker any input names on each tradeDate, shaped as plans so finished_after applies."""

    days: dict[str, set[str]] = {}
    for plan in [*plans, *(plan for rows in others.values() for plan in rows)]:
        days.setdefault(plan["tradeDate"], set()).update(plan_tickers(plan))
    for entry in groups:
        days.setdefault(entry["tradeDate"], set()).update(swing_groups.tickers([entry]))
    return [{"tradeDate": day, "candidates": [{"ticker": t} for t in sorted(days[day])]} for day in sorted(days)]


def fetch_daily(symbol: str, start: datetime, end: datetime, *, retries: int = 4) -> dict[str, Bar]:
    """Yahoo daily bars keyed by their New York session date."""

    params = {"period1": int(start.timestamp()), "period2": int(end.timestamp()), "interval": "1d"}
    headers = {"Accept": "application/json", "User-Agent": "rebalancing-swing-backtest/1.0 data-pipeline"}
    last: Exception | None = None
    for attempt in range(1, retries + 1):
        url = (YAHOO_CHART_URL if attempt % 2 else YAHOO_CHART_FALLBACK_URL).format(symbol=yahoo_symbol(symbol))
        try:
            response = requests.get(url, params=params, headers=headers, timeout=20)
            response.raise_for_status()
            result = response.json()["chart"]["result"][0]
            quote = result["indicators"]["quote"][0]
            out = {}
            for index, stamp in enumerate(result.get("timestamp") or []):
                values = [quote[key][index] for key in ("open", "high", "low", "close")]
                if all(isinstance(v, (int, float)) and math.isfinite(v) for v in values):
                    day = datetime.fromtimestamp(stamp, NEW_YORK).date().isoformat()
                    out[day] = [int(stamp), *(round(float(v), 4) for v in values)]
            return out
        except Exception as error:  # noqa: BLE001 - retried, then raised with context
            last = error
            if attempt < retries:
                time.sleep(min(20, 2 ** attempt))
    raise RuntimeError(f"Yahoo 1d {symbol} 수집 실패: {last}") from last


def fetch_daily_any(symbol: str, start: str, begin: datetime, end: datetime) -> tuple[dict[str, Bar], str]:
    """Daily bars from Meritz when they reach back to ``start``, else from Yahoo: (bars, source)."""

    try:
        bars = meritz_quotes.fetch_daily_bars(symbol, begin.astimezone(NEW_YORK).date(), end.astimezone(NEW_YORK).date())
        if bars and min(bars) <= start:
            return bars, "Meritz"
        LOGGER.warning("%s: Meritz daily bars do not reach back to %s; using Yahoo", symbol, start)
    except (meritz_quotes.MeritzUnavailable, requests.RequestException, ValueError) as error:
        LOGGER.warning("%s: Meritz daily bars unavailable (%s); using Yahoo", symbol, error)
    return fetch_daily(symbol, begin, end), "Yahoo"


def plan_tickers(plan: dict) -> set[str]:
    """Every ticker a plan can buy: its priority candidates and the rest of the report's candidates."""

    universe = (plan.get("research") or {}).get("universe") or []
    return {item["ticker"] for item in plan["candidates"]} | {row["ticker"] for row in universe if row.get("ticker")}


def finished_after(plans: list[dict]) -> dict[str, str]:
    """For each ticker whose last candidacy is more than ACTIVE_PLANS plans old, the tradeDate of the plan
    ACTIVE_PLANS after it: a cached copy fetched on or after that day already holds every bar a
    simulation can use (a position is sold within MAX_HOLD_SESSIONS sessions), so it is final."""

    last: dict[str, int] = {}
    for index, plan in enumerate(plans):
        for ticker in plan_tickers(plan):
            last = {**last, ticker: index}
    return {ticker: plans[index + ACTIVE_PLANS]["tradeDate"] for ticker, index in last.items()
            if index + ACTIVE_PLANS < len(plans)}


def load_bars(folder: Path, tickers: set[str], start: str, now: datetime, final: dict[str, str] | None = None
              ) -> tuple[dict[str, dict[str, Bar]], dict[str, str]]:
    """Daily bars per ticker, refetched once per New York day; today's session is left out until after 17:00.
    A ticker in ``final`` whose cached copy was fetched on or after its date is not refetched (see
    finished_after), so the daily fetch stays as small as the tickers still in play over years of plans.
    Also returns each ticker's source (Meritz, Yahoo, or the earlier cache when both fail)."""

    folder.mkdir(parents=True, exist_ok=True)
    local = now.astimezone(NEW_YORK)
    begin = datetime.fromisoformat(start).replace(tzinfo=timezone.utc) - timedelta(days=7)
    bars, sources = {}, {}
    for ticker in sorted(tickers):
        path = folder / f"{ticker.replace('^', '_')}.json"
        cached = json.loads(path.read_text(encoding="utf-8")) if path.exists() else None
        if cached and (cached.get("fetched") == local.date().isoformat()
                       or cached.get("fetched", "") >= (final or {}).get(ticker, "9999")):
            source = cached.get("source", "Yahoo")
        else:
            try:
                fetched, source = fetch_daily_any(ticker, start, begin, now + timedelta(days=1))
                cached = {"fetched": local.date().isoformat(), "source": source, "bars": fetched}
                path.write_text(json.dumps(cached), encoding="utf-8")
            except RuntimeError:
                if not cached:
                    raise
                LOGGER.warning("%s: Meritz and Yahoo failed; using the copy fetched %s", ticker, cached.get("fetched"))
                source = f"이전 캐시({cached.get('fetched')})"
        series = dict(cached["bars"])
        if local.hour < 17:
            series.pop(local.date().isoformat(), None)
        bars[ticker] = series
        sources[ticker] = source
    return bars, sources


def _stamp(iso: str) -> int:
    return int(datetime.fromisoformat(iso.replace("Z", "+00:00")).timestamp())


def session_bar(record: dict, ticker: str) -> Bar | None:
    """The record's regular-session 5-minute bars as one daily bar, or None unless they reach the close."""

    opens, closes = _stamp(record["session"]["open"]), _stamp(record["session"]["close"])
    regular = [bar for bar in (record.get("bars") or {}).get(ticker) or [] if opens <= bar[0] < closes]
    if not regular or regular[-1][0] < closes - swing.BAR_SECONDS:
        return None
    return [opens, regular[0][1], max(bar[2] for bar in regular), min(bar[3] for bar in regular), regular[-1][4]]


def with_latest_session(bars: dict[str, dict[str, Bar]], records: list[dict]) -> tuple[dict[str, dict[str, Bar]], str | None]:
    """Replace the newest recorded session's daily bars with that session's own 5-minute bars.

    Why: right after the close the quote server's daily bar for that day can still be unsettled
    (the 2026-12-15 run at 18:15 New York got a SPY bar that did not match the session), while the
    account's record already holds the whole session. Only that one session is replaced; earlier
    days keep the daily bars, which are settled by then. Returns the bars and a report note."""

    if not records:
        return bars, None
    record = max(records, key=lambda r: r["date"])
    day = record["date"]
    fixed = {ticker: bar for ticker in bars if (bar := session_bar(record, ticker)) is not None}
    if not fixed:
        return bars, None
    out = {ticker: ({**series, day: fixed[ticker]} if ticker in fixed else series) for ticker, series in bars.items()}
    return out, f"{day} 일봉: 계좌 기록의 5분 봉으로 만듦({len(fixed)}종목, 장 마감 직후 일봉은 확정 전일 수 있음)"


def write_trades(path: Path, results) -> None:
    with path.open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow([field.name for field in fields(RoundTrip)])
        for _, _, trips in results:
            writer.writerows([[t.variant, t.ticker, t.entry_date, t.exit_date or "", t.state, t.setup, t.group,
                               f"{t.ret:.6f}", t.finished, t.reasons,
                               "" if t.reward_risk is None else f"{t.reward_risk:.3f}", "" if t.size_guide is None else t.size_guide]
                              for t in trips])


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--dir", type=Path, default=CACHE_DIR)
    parser.add_argument("--download", action="store_true", help="copy market-report bundles from R2 first (read only)")
    parser.add_argument("--bucket", default=os.environ.get("R2_BUCKET_NAME", "closeprice"))
    parser.add_argument("--start", default=None,
                        help=f"first tradeDate to use (default: {BACKTEST_YEARS} years before the newest plan, not before {DATA_START})")
    parser.add_argument("--out", type=Path, default=OUTPUT_DIR)
    parser.add_argument("--records", type=Path, default=RESEARCH_DIR,
                        help="the account's session records; the newest one's 5-minute bars replace that day's daily bars")
    parser.add_argument("--reuse-plans", action="store_true",
                        help="use --dir/plans.json as it is (e.g. from the review artifact) instead of building it from bundles")
    args = parser.parse_args(argv)
    bundles = args.dir / "bundles"
    if args.download:
        # Bundles are named by their display date; a week before the window covers every tradeDate in it.
        today = datetime.now(NEW_YORK).date()
        first = args.start or max(DATA_START, (datetime.fromisoformat(years_before(today.isoformat(), BACKTEST_YEARS))
                                               - timedelta(days=7)).date().isoformat())
        print(f"copied {download_bundles(bundles, args.bucket, first)} bundles")
    if not args.reuse_plans and bundles.is_dir():
        # Bundles published before 2026-12-23 lack the four-phase plan the account trades (CURRENT_RULES):
        # it is added to the local copies, so the replay buys what the account bought.
        from .phase_backfill import fill_bundles

        fill_bundles(bundles)
    built = (json.loads((args.dir / "plans.json").read_text(encoding="utf-8")) if args.reuse_plans
             else build_plans(bundles, args.dir / "plans.json"))
    start = args.start or (window_start(max(plan["tradeDate"] for plan in built)) if built else DATA_START)
    plans = [plan for plan in built if plan["tradeDate"] >= start]
    if not plans:
        raise SystemExit("no plans: run with --download first")
    groups, others = selection_inputs(args.dir, bundles, args.reuse_plans)
    every = tickers_by_day(plans, {count: [p for p in rows if p["tradeDate"] >= start] for count, rows in others.items()},
                           [entry for entry in groups if entry["tradeDate"] >= start])
    tickers = {item["ticker"] for plan in every for item in plan["candidates"]} | {BENCHMARK}
    bars, sources = load_bars(args.dir / "bars", tickers, plans[0]["tradeDate"], datetime.now(timezone.utc),
                              finished_after(every))
    records = load_records(args.records) if args.records.is_dir() else []
    bars, note = with_latest_session(bars, records)
    days = sorted(day for day in bars[BENCHMARK] if day >= plans[0]["tradeDate"])
    results = []
    for variant in VARIANTS:
        account, curve, entries = simulate(variant, plans, bars, days)
        results.append((variant, curve, round_trips(variant, account, entries)))
    args.out.mkdir(parents=True, exist_ok=True)
    account_start = records[0]["date"] if records else ACCOUNT_START
    (args.out / "report.md").write_text(report(results, plans, days, bars, sources, (note,) if note else (),
                                               tuple(current_period(records, plans, bars, days)),
                                               tuple(periods(plans, bars, days, account_start))), encoding="utf-8")
    write_trades(args.out / "trades.csv", results)
    print(f"saved {args.out / 'report.md'} and {args.out / 'trades.csv'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

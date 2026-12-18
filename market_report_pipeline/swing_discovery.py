"""Finding new hypotheses in the account's own trades (2026-12-18).

The other sections judge rules chosen in advance. This one looks for new ones in what the account
actually did since it started (the live period), in three areas, each by a fixed list of features
or patterns so that the search itself is not fitted to the latest trade:

1. stock selection: within each day's report pool, did candidates high (or low) on a feature beat
   the others over the next 5 sessions (against SPY)?
2. what the account buys: did the current rules' trades with a feature do worse than the rest, and
   did the candidates a filter skipped do better than the ones bought that day?
3. how it trades: how often after a buy or a sell the price did what a different rule would have
   caught (recovered after a stop, ran on after a take-profit, gave back the gain, ...).

What the live period shows is only a lead: it was found on the data it would be judged on. A lead
becomes a new-hypothesis candidate only when the validation period (before the account started,
not used to find it) shows the same; the reviewer then writes it up as a hypothesis and the record
replay's bar decides, like every other rule. Thresholds below are fixed; the reviewer never tunes them.

Reads the backtest cache and the records; reads or converts no dates beyond each plan's tradeDate
and the daily bars' own session keys.

    python -m market_report_pipeline.swing_discovery
"""

from __future__ import annotations

import argparse
import json
import statistics
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from . import swing_account as swing
from . import swing_backtest as bt
from .swing_analysis import CACHE_DIR as RECORDS_DIR
from .swing_analysis import load_records
from .swing_exits import _live
from .swing_picks import picked, reward_risk
from .swing_selection import MAIN_HORIZON, load_cached_bars, picks

HEADING = "## 새 가설 찾기"
OUTPUT_DIR = Path("data/results/swing-discovery")
#: A lead needs this many live days (area 1) or cases (areas 2 and 3).
MIN_LIVE_DAYS = 5
MIN_CASES = 3
#: Area 1: a feature's daily high-half − low-half gap must be this large and point the same way on
#: at least LEAN of the days; the validation period must show the same sign by at least CONFIRM.
GAP = 0.01
LEAN = 0.7
CONFIRM = 0.0025
MIN_VALIDATION = 10
#: Area 2: a group of trades is a lead when it averages LOSS or worse and trails the rest by SPREAD.
LOSS = -0.01
SPREAD = 0.02
#: Area 3: sessions looked at after a sell; the share of cases the validation period needs to confirm.
AFTER = 5
COMMON = 0.25

Row = dict
Feature = tuple[str, Callable[[Row], float | None]]


def _number(value) -> float | None:
    return float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else None


def _stop_pct(row: Row) -> float | None:
    value = _number((row.get("plan") or {}).get("stopPct"))
    return None if value is None else abs(value)


#: Numeric features of a report candidate (a research.universe row).
FEATURES: tuple[Feature, ...] = (
    ("20일 수익률", lambda row: _number(row.get("return20d"))),
    ("거래량 비율", lambda row: _number(row.get("volumeRatio"))),
    ("손절폭", _stop_pct),
    ("손익비", reward_risk),
    ("그룹 순위 숫자 (클수록 낮은 순위)", lambda row: _number(row.get("groupRank"))),
)
#: Yes/no features of a report candidate.
FLAGS: tuple[tuple[str, Callable[[Row], bool]], ...] = (
    ("ETF", lambda row: row.get("kind") == "ETF"),
    ("경고 있음", lambda row: bool(row.get("warnings"))),
)


@dataclass(frozen=True)
class Lean:
    days: int
    gap: float | None
    share: float | None


def _mean(values: list[float]) -> float | None:
    return statistics.fmean(values) if values else None


def _split(plans: list[dict], days: list[str], account_start: str) -> tuple[list[dict], list[dict], list[str], list[str]]:
    return ([p for p in plans if p["tradeDate"] < account_start], [p for p in plans if p["tradeDate"] >= account_start],
            [d for d in days if d < account_start], [d for d in days if d >= account_start])


def _universe(plan: dict) -> list[Row]:
    return [row for row in (plan.get("research") or {}).get("universe") or [] if row.get("ticker")]


# --------------------------------------------------------------------------------------------
# 1. Stock selection: features of the report pool


def relative_returns(plans: list[dict], bars: dict, days: list[str]) -> dict[tuple[str, str], float]:
    """(day, ticker) -> the candidate's MAIN_HORIZON-session return less SPY's, where it is known."""

    return {(p.day, p.ticker): p.returns[MAIN_HORIZON][1] for p in picks(plans, bars, days) if MAIN_HORIZON in p.returns}


def lean(plans: list[dict], rel: dict, key: Callable[[Row], float | None] | None = None,
         flag: Callable[[Row], bool] | None = None) -> Lean:
    """Per day, the high half (or the flagged rows) minus the rest; averaged over the days it can be had."""

    gaps = []
    for plan in plans:
        rows = [(row, rel[(plan["tradeDate"], row["ticker"])]) for row in _universe(plan) if (plan["tradeDate"], row["ticker"]) in rel]
        if key is not None:
            valued = sorted((value, ret) for value, ret in ((key(row), ret) for row, ret in rows) if value is not None)
            if len(valued) < 4:
                continue
            half = len(valued) // 2
            low, high = [ret for _, ret in valued[:half]], [ret for _, ret in valued[-half:]]
        else:
            high = [ret for row, ret in rows if flag(row)]
            low = [ret for row, ret in rows if not flag(row)]
            if not high or not low:
                continue
        gaps.append(statistics.fmean(high) - statistics.fmean(low))
    if not gaps:
        return Lean(0, None, None)
    return Lean(len(gaps), statistics.fmean(gaps), sum(gap > 0 for gap in gaps) / len(gaps))


def lean_verdict(live: Lean, validation: Lean, high: str) -> str:
    if live.days < MIN_LIVE_DAYS or live.gap is None:
        return f"표본 부족 ({live.days}일 < {MIN_LIVE_DAYS})"
    if abs(live.gap) < GAP or LEAN > live.share > 1 - LEAN:
        return "뚜렷하지 않음"
    side = high if live.gap > 0 else "반대쪽"
    if validation.days < MIN_VALIDATION or validation.gap is None:
        return f"실마리: {side}이 나음 (검증기간 확인 불가)"
    if validation.gap * live.gap > 0 and abs(validation.gap) >= CONFIRM:
        return f"**새 가설 후보**: {side} 우선"
    return f"실증기간에서만 ({side}이 나았지만 검증기간은 다름)"


def _lean_cell(item: Lean) -> str:
    if item.gap is None:
        return "—"
    return f"{bt._pct(item.gap)} · {item.share:.0%} ({item.days}일)"


def selection_section(plans: list[dict], bars: dict, days: list[str], account_start: str) -> list[str]:
    before, after, _, _ = _split(plans, days, account_start)
    rel = relative_returns(plans, bars, days)
    lines = ["", "### 1. 종목 선정: 리포트 후보의 특징별 5거래일 (SPY 대비)", "",
             "- 날마다 그날 후보를 특징 값으로 반씩 나눠(값이 높은 절반 − 낮은 절반, 예/아니오는 해당 − 나머지) 5거래일 SPY 대비 수익률 차이를 냅니다.",
             f"- 칸: 평균 차이 · 차이가 +인 날의 비율 (날 수). 실마리: 실증기간 {MIN_LIVE_DAYS}일 이상, 차이 {GAP:.0%}p 이상, "
             f"{LEAN:.0%} 이상의 날이 같은 방향. 검증기간도 같은 방향({CONFIRM * 100:.2f}%p 이상)이면 새 가설 후보입니다.", "",
             "| 특징 | 실증기간 | 검증기간 | 판단 |", "|---|---:|---:|---|"]
    for name, key in FEATURES:
        live, validation = lean(after, rel, key=key), lean(before, rel, key=key)
        lines.append(f"| {name} 높은 쪽 | {_lean_cell(live)} | {_lean_cell(validation)} | {lean_verdict(live, validation, '높은 쪽')} |")
    for name, flag in FLAGS:
        live, validation = lean(after, rel, flag=flag), lean(before, rel, flag=flag)
        lines.append(f"| {name} | {_lean_cell(live)} | {_lean_cell(validation)} | {lean_verdict(live, validation, name + ' 쪽')} |")
    return lines


# --------------------------------------------------------------------------------------------
# 2. What the account buys: the current rules' trades by feature, and what the filters skipped


@dataclass(frozen=True)
class Run:
    """One run of the current rules over a period: its trips, its account and the plans by day."""

    trips: list[bt.RoundTrip]
    account: dict
    plans: dict[str, dict]


def runs(plans: list[dict], bars: dict, days: list[str], records: list[dict], account_start: str) -> tuple[Run | None, Run | None]:
    """(validation on daily bars, live on the 5-minute records), each fresh from $10,000."""

    before, after, val_days, _ = _split(plans, days, account_start)
    validation = None
    if before and val_days:
        account, _, entries = bt.simulate(bt.CURRENT_RULES, before, bars, val_days)
        validation = Run(bt.round_trips(bt.CURRENT_RULES, account, entries), account, {p["tradeDate"]: p for p in before})
    live = None
    if records and after:
        result = _live(bt.CURRENT_RULES, after, records)
        if result is not None:
            live = Run(result[1], result[2], {p["tradeDate"]: p for p in after})
    return validation, live


def _row(run: Run, trip: bt.RoundTrip) -> Row:
    plan = run.plans.get(trip.entry_date) or {}
    return next((row for row in _universe(plan) if row["ticker"] == trip.ticker), {})


def _open_gap(bars: dict, days: list[str], ticker: str, day: str) -> float | None:
    series = bars.get(ticker) or {}
    if day not in days or days.index(day) == 0:
        return None
    today, before = series.get(day), series.get(days[days.index(day) - 1])
    return today[1] / before[4] - 1 if today and before and before[4] else None


def trade_features(bars: dict, days: list[str]) -> tuple[Feature, ...]:
    """Numeric features of a trip, read through its universe row (or its entry note)."""

    return (
        ("손익비 (매수 시점)", lambda item: item[1].reward_risk),
        ("20일 수익률", lambda item: _number(item[0].get("return20d"))),
        ("손절폭", lambda item: _stop_pct(item[0])),
        ("거래량 비율", lambda item: _number(item[0].get("volumeRatio"))),
        ("장 시작 갭 (전일 종가 대비)", lambda item: _open_gap(bars, days, item[1].ticker, item[1].entry_date)),
    )


TRADE_GROUPS: tuple[tuple[str, Callable[[tuple[Row, bt.RoundTrip]], str]], ...] = (
    ("셋업", lambda item: item[1].setup),
    ("시장 상태", lambda item: item[1].state),
    ("리포트 비중", lambda item: f"×{item[1].size_guide:g}" if item[1].size_guide is not None else "—"),
    ("종류", lambda item: "ETF" if item[0].get("kind") == "ETF" else "종목"),
)


#: Trade features that are ratios of a price (shown as %); the others are plain numbers.
PERCENT_FEATURES = ("20일 수익률", "손절폭", "장 시작 갭 (전일 종가 대비)")


def _cut_label(name: str, cut: float) -> str:
    return f"{cut * 100:+.2f}%" if name in PERCENT_FEATURES else f"{cut:.2f}"


def _buckets(run: Run, bars: dict, days: list[str], cuts: dict[str, float]) -> dict[str, dict[str, list[float]]]:
    """(feature -> bucket -> returns) of a run's trips; numeric features are cut where ``cuts`` says."""

    items = [(_row(run, trip), trip) for trip in run.trips]
    out: dict[str, dict[str, list[float]]] = {}
    for name, key in TRADE_GROUPS:
        for item in items:
            out.setdefault(name, {}).setdefault(key(item), []).append(item[1].ret)
    for name, key in trade_features(bars, days):
        if name not in cuts:
            continue
        for item in items:
            value = key(item)
            if value is not None:
                cut = _cut_label(name, cuts[name])
                label = f"{cut} 이상" if value >= cuts[name] else f"{cut} 미만"
                out.setdefault(name, {}).setdefault(label, []).append(item[1].ret)
    return out


def medians(run: Run, bars: dict, days: list[str]) -> dict[str, float]:
    """Where to cut each numeric feature: its median over the live trips (the validation uses the same cut)."""

    items = [(_row(run, trip), trip) for trip in run.trips]
    cuts = {}
    for name, key in trade_features(bars, days):
        values = [value for value in (key(item) for item in items) if value is not None]
        if len(values) >= 2 * MIN_CASES:
            cuts[name] = statistics.median(values)
    return cuts


def bucket_verdict(live: list[float], live_rest: list[float], val: list[float], val_rest: list[float]) -> str:
    if len(live) < MIN_CASES or not live_rest:
        return f"표본 부족 ({len(live)}건 < {MIN_CASES})" if len(live) < MIN_CASES else "비교 대상 없음"
    mean, rest = statistics.fmean(live), statistics.fmean(live_rest)
    if mean > LOSS or rest - mean < SPREAD:
        return "뚜렷하지 않음"
    if len(val) < MIN_CASES or not val_rest:
        return "실마리: 이 묶음 제외 (검증기간 확인 불가)"
    if statistics.fmean(val) < statistics.fmean(val_rest) - CONFIRM:
        return "**새 가설 후보**: 이 묶음 매수 제외"
    return "실증기간에서만 (검증기간은 나쁘지 않음)"


def _ret_cell(values: list[float]) -> str:
    return f"{bt._pct(_mean(values))} · {len(values)}" if values else "—"


def trades_section(validation: Run | None, live: Run | None, bars: dict, days: list[str]) -> list[str]:
    lines = ["", "### 2. 매매 대상 선정 ① 지금 규칙의 거래를 특징별로 (거래당 평균 · 수, 보유 중은 현재가)", "",
             f"- 실마리: 실증기간 {MIN_CASES}건 이상이고 평균 {LOSS:.0%} 이하이며 나머지보다 {SPREAD:.0%}p 넘게 나쁨. "
             "검증기간에도 나머지보다 나쁘면 새 가설 후보(그 묶음 매수 제외)입니다.",
             "- 숫자 특징은 실증기간 거래의 중앙값에서 나누고, 검증기간도 같은 값에서 나눕니다.", ""]
    if live is None or not live.trips:
        return [*lines, "(실증기간 거래 없음)"]
    cuts = medians(live, bars, days)
    live_b = _buckets(live, bars, days, cuts)
    val_b = _buckets(validation, bars, days, cuts) if validation else {}
    lines += ["| 특징 | 묶음 | 실증기간 | 나머지 | 검증기간 | 나머지 | 판단 |", "|---|---|---:|---:|---:|---:|---|"]
    hidden = 0
    for name, groups in live_b.items():
        for label, values in sorted(groups.items()):
            rest = [v for other, vs in groups.items() if other != label for v in vs]
            val_groups = val_b.get(name, {})
            val, val_rest = val_groups.get(label, []), [v for other, vs in val_groups.items() if other != label for v in vs]
            if len(values) < MIN_CASES:
                hidden += 1
                continue
            lines.append(f"| {name} | {label} | {_ret_cell(values)} | {_ret_cell(rest)} | {_ret_cell(val)} | {_ret_cell(val_rest)} | "
                         f"{bucket_verdict(values, rest, val, val_rest)} |")
    if hidden:
        lines += ["", f"- 실증기간 {MIN_CASES}건 미만인 묶음 {hidden}개는 생략했습니다."]
    return lines


def holdings_at_open(account: dict, day: str) -> set[str]:
    """Tickers the account held when ``day`` opened (bought before it, not sold out before it)."""

    shares: dict[str, int] = {}
    for trade in account["trades"]:
        if trade["date"] >= day:
            continue
        shares[trade["ticker"]] = shares.get(trade["ticker"], 0) + (trade["shares"] if trade["side"] == "BUY" else -trade["shares"])
    return {ticker for ticker, count in shares.items() if count > 0}


def skip_reason(plan: dict, item: dict, open_price: float, held: set[str]) -> str:
    """Why the current rules would not buy ``item`` at the open (the account's own checks, in order)."""

    state = ((plan.get("research") or {}).get("market") or {}).get("state") or "—"
    if item["ticker"] in held:
        return "이미 보유 중"
    if bt._skips_setup(bt.rules_on(bt.CURRENT_RULES, plan["tradeDate"]), item, state):
        return f"{state}에서 {item['setup']} 제외"
    _, reason = swing.buy(swing.new_account(plan["tradeDate"]), item, plan["tradeDate"], 0, open_price, False,
                          swing.size_multiplier(plan))
    return reason or "현금 부족·매수 중지 등"


def skipped(run: Run, bars: dict, rel: dict) -> dict[str, list[tuple[str, str, float, float | None]]]:
    """reason -> [(day, ticker, its relative return, the mean of that day's buys)] for priority candidates not bought."""

    bought: dict[str, set[str]] = {}
    for trade in run.account["trades"]:
        if trade["side"] == "BUY":
            bought.setdefault(trade["date"], set()).add(trade["ticker"])
    out: dict[str, list] = {}
    for day, plan in sorted(run.plans.items()):
        buys = [rel[(day, t)] for t in bought.get(day, set()) if (day, t) in rel]
        held = holdings_at_open(run.account, day)
        for item in picked(plan):
            bar = (bars.get(item["ticker"]) or {}).get(day)
            if item["ticker"] in bought.get(day, set()) or bar is None or (day, item["ticker"]) not in rel:
                continue
            out.setdefault(skip_reason(plan, item, bar[1], held), []).append((day, item["ticker"], rel[(day, item["ticker"])], _mean(buys)))
    return out


def _missed_gap(cases: list[tuple[str, str, float, float | None]]) -> float | None:
    pairs = [ret - buys for _, _, ret, buys in cases if buys is not None]
    return _mean(pairs)


def missed_verdict(live: list, validation: list) -> str:
    gap = _missed_gap(live)
    if len(live) < MIN_CASES or gap is None:
        return f"표본 부족 ({len(live)}건 < {MIN_CASES})" if len(live) < MIN_CASES else "그날 매수 없음"
    if gap < SPREAD:
        return "뚜렷하지 않음"
    val_gap = _missed_gap(validation)
    if len(validation) < MIN_CASES or val_gap is None:
        return "실마리: 이 필터 완화 (검증기간 확인 불가)"
    if val_gap >= CONFIRM:
        return "**새 가설 후보**: 이 필터 완화"
    return "실증기간에서만 (검증기간은 걸러낸 쪽이 낫지 않음)"


def missed_section(validation: Run | None, live: Run | None, bars: dict, rel: dict) -> list[str]:
    lines = ["", "### 3. 매매 대상 선정 ② 우선 후보인데 사지 않은 종목 (이유별, 5거래일 SPY 대비)", "",
             f"- 칸: 사지 않은 종목 평균 · 수 / 같은 날 산 종목보다 (그날 산 종목이 있을 때). 실마리: {MIN_CASES}건 이상이고 "
             f"산 종목보다 {SPREAD:.0%}p 넘게 나음. 검증기간에도 나으면 새 가설 후보(그 필터 완화)입니다.", "",
             "| 사지 않은 이유 | 실증기간 | 산 종목보다 | 검증기간 | 산 종목보다 | 실증기간 예 | 판단 |", "|---|---:|---:|---:|---:|---|---|"]
    live_s = skipped(live, bars, rel) if live else {}
    val_s = skipped(validation, bars, rel) if validation else {}
    if not live_s:
        return [*lines, "| (실증기간에 사지 않은 우선 후보 없음, 또는 5거래일이 아직 안 지남) | — | — | — | — | — | — |"]
    for reason in sorted(live_s, key=lambda r: -len(live_s[r])):
        cases, val = live_s[reason], val_s.get(reason, [])
        examples = ", ".join(f"{t} {d[5:]}" for d, t, _, _ in cases[:4])
        lines.append(f"| {reason} | {_ret_cell([c[2] for c in cases])} | {bt._pct(_missed_gap(cases))} | "
                     f"{_ret_cell([c[2] for c in val])} | {bt._pct(_missed_gap(val))} | {examples} | {missed_verdict(cases, val)} |")
    return lines


# --------------------------------------------------------------------------------------------
# 3. How it trades: what the price did after the account's buys and sells


@dataclass(frozen=True)
class Pattern:
    name: str
    rule: str
    #: (run, bars, days) -> [(case label, matched)] over every trade the pattern applies to.
    find: Callable[[Run, dict, list[str]], list[tuple[str, bool]]]


def _item(run: Run, ticker: str, day: str) -> dict | None:
    plan = run.plans.get(day)
    return next((item for item in picked(plan) if item["ticker"] == ticker), None) if plan else None


def _lots(run: Run) -> list[tuple[dict, list[dict]]]:
    """Each buy with its sells, in order."""

    lots, open_lots = [], {}
    for trade in run.account["trades"]:
        if trade["side"] == "BUY":
            open_lots[trade["ticker"]] = (trade, [])
            lots.append(open_lots[trade["ticker"]])
        elif trade["ticker"] in open_lots:
            open_lots[trade["ticker"]][1].append(trade)
    return lots


def _window(bars: dict, days: list[str], ticker: str, start: str, end: str | None, inclusive: bool = True) -> list[list]:
    series = bars.get(ticker) or {}
    picked_days = [d for d in days if (d >= start if inclusive else d > start) and (end is None or d <= end)]
    return [series[d] for d in picked_days if d in series]


def _after(days: list[str], day: str) -> str | None:
    later = [d for d in days if d > day]
    return later[min(AFTER, len(later)) - 1] if later else None


def _label(trade: dict) -> str:
    return f"{trade['ticker']} {trade['date'][5:]}"


def _recovered_after_stop(run: Run, bars: dict, days: list[str]) -> list[tuple[str, bool]]:
    out = []
    for buy, sells in _lots(run):
        item = _item(run, buy["ticker"], buy["date"])
        for sell in sells:
            if sell["reason"].startswith("손절") and item and _after(days, sell["date"]):
                after = _window(bars, days, sell["ticker"], sell["date"], _after(days, sell["date"]), inclusive=False)
                out.append((_label(sell), any(bar[2] >= item["target1"] for bar in after)))
    return out


def _ran_on_after_sale(run: Run, bars: dict, days: list[str]) -> list[tuple[str, bool]]:
    out = []
    for buy, sells in _lots(run):
        item = _item(run, buy["ticker"], buy["date"])
        for sell in sells:
            if not sell["reason"].startswith("손절") and item and _after(days, sell["date"]):
                after = _window(bars, days, sell["ticker"], sell["date"], _after(days, sell["date"]), inclusive=False)
                out.append((_label(sell), any(bar[2] >= sell["price"] + item["atr"] for bar in after)))
    return out


def _gave_back(run: Run, bars: dict, days: list[str]) -> list[tuple[str, bool]]:
    out = []
    for buy, sells in _lots(run):
        if not sells or not any(s["reason"].startswith("1차 익절") for s in sells) or sum(s["shares"] for s in sells) < buy["shares"]:
            continue
        last = sells[-1]
        held = _window(bars, days, buy["ticker"], buy["date"], last["date"])
        peak = max((bar[4] for bar in held), default=buy["price"]) / buy["price"] - 1
        out.append((_label(last), peak > 0 and last["price"] / buy["price"] - 1 < peak / 2))
    return out


def _near_first_then_stopped(run: Run, bars: dict, days: list[str]) -> list[tuple[str, bool]]:
    out = []
    for buy, sells in _lots(run):
        item = _item(run, buy["ticker"], buy["date"])
        if not item or not sells or not sells[0]["reason"].startswith("손절"):
            continue
        held = _window(bars, days, buy["ticker"], buy["date"], sells[0]["date"])
        near = buy["price"] + 0.7 * (item["target1"] - buy["price"])
        out.append((_label(sells[0]), any(bar[2] >= near for bar in held)))
    return out


def _fell_on_day_one(run: Run, bars: dict, days: list[str]) -> list[tuple[str, bool]]:
    out = []
    for buy, _ in _lots(run):
        item = _item(run, buy["ticker"], buy["date"])
        bar = (bars.get(buy["ticker"]) or {}).get(buy["date"])
        if item and bar:
            out.append((_label(buy), bar[4] <= buy["price"] - 0.5 * item["atr"]))
    return out


PATTERNS: tuple[Pattern, ...] = (
    Pattern("손절 뒤 5거래일 안에 1차 익절가 회복", "손절 기준 (손절폭 넓히기, H-18류)", _recovered_after_stop),
    Pattern("익절 매도 뒤 5거래일 안에 매도가 + 1 ATR 넘게 상승", "익절 늦추기 (추적 −4 ATR, 나머지 2차만 등)", _ran_on_after_sale),
    Pattern("1차 익절 뒤 최고 수익(종가)의 절반 넘게 반납하고 끝남", "추적 매도 좁히기 (추적 −2 ATR)", _gave_back),
    Pattern("손절 전에 1차 익절가까지 70% 넘게 갔다가 밀림", "1차 익절가 앞당기기 (70% 지점)", _near_first_then_stopped),
    Pattern("매수 첫날 종가가 매수가 − 0.5 ATR 아래", "진입 시점 (장 시작 대신 확인 뒤 매수, 새 규칙 필요)", _fell_on_day_one),
)


def pattern_verdict(live: list[tuple[str, bool]], validation: list[tuple[str, bool]]) -> str:
    count = sum(matched for _, matched in live)
    if count < MIN_CASES:
        return f"아직 {count}건 < {MIN_CASES}"
    if len(validation) < MIN_CASES:
        return "실마리 (검증기간 확인 불가)"
    if sum(matched for _, matched in validation) / len(validation) >= COMMON:
        return "**새 가설 후보**: 오른쪽 규칙을 시험"
    return f"실증기간에서만 (검증기간 {COMMON:.0%} 미만)"


def _share(cases: list[tuple[str, bool]]) -> str:
    if not cases:
        return "—"
    count = sum(matched for _, matched in cases)
    return f"{count}/{len(cases)} ({count / len(cases):.0%})"


def patterns_section(validation: Run | None, live: Run | None, bars: dict, days: list[str]) -> list[str]:
    lines = ["", "### 4. 매매법: 매수·매도 뒤 가격 (일봉, 해당 건/대상 거래)", "",
             f"- 실마리: 실증기간 {MIN_CASES}건 이상. 검증기간에도 {COMMON:.0%} 이상의 거래에서 같은 일이 있으면 새 가설 후보이고, "
             "'시험할 규칙'을 Variant 줄이나 익절 방식 비교에 넣어 기존 기준으로 판정합니다.", "",
             "| 무슨 일 | 실증기간 | 검증기간 | 실증기간 예 | 시험할 규칙 | 판단 |", "|---|---:|---:|---|---|---|"]
    for pattern in PATTERNS:
        live_cases = pattern.find(live, bars, days) if live else []
        val_cases = pattern.find(validation, bars, days) if validation else []
        examples = ", ".join(label for label, matched in live_cases if matched)[:120] or "—"
        lines.append(f"| {pattern.name} | {_share(live_cases)} | {_share(val_cases)} | {examples} | {pattern.rule} | "
                     f"{pattern_verdict(live_cases, val_cases)} |")
    return lines


# --------------------------------------------------------------------------------------------


def report(plans: list[dict], bars: dict, days: list[str], records: list[dict], account_start: str) -> str:
    validation, live = runs(plans, bars, days, records, account_start)
    rel = relative_returns(plans, bars, days)
    lines = [f"{HEADING} (실제 거래에서, 계좌 시작 {account_start} 기준)", "",
             "미리 정한 규칙을 채점하는 다른 절과 달리, 계좌가 실제로 거래한 기간(실증기간)에서 새 규칙의 실마리를 찾습니다. "
             "실마리는 찾은 데이터로는 판정하지 않습니다. 찾는 데 쓰지 않은 검증기간에서도 같으면 '새 가설 후보'가 되고, "
             "가설로 올린 뒤에는 기록 재현의 기준으로 판정합니다.",
             *selection_section(plans, bars, days, account_start),
             *trades_section(validation, live, bars, days),
             *missed_section(validation, live, bars, rel),
             *patterns_section(validation, live, bars, days)]
    return "\n".join(lines) + "\n"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--dir", type=Path, default=bt.CACHE_DIR, help="the backtest cache (plans.json, bars/)")
    parser.add_argument("--records", type=Path, default=RECORDS_DIR)
    parser.add_argument("--out", type=Path, default=OUTPUT_DIR)
    args = parser.parse_args(argv)
    plans_path = args.dir / "plans.json"
    if not plans_path.exists():
        raise SystemExit(f"no plans at {plans_path}: run swing_backtest first")
    built = json.loads(plans_path.read_text(encoding="utf-8"))
    start = bt.window_start(max(plan["tradeDate"] for plan in built)) if built else bt.DATA_START
    plans = [plan for plan in built if plan["tradeDate"] >= start]
    bars = load_cached_bars(args.dir / "bars")
    if not plans or bt.BENCHMARK not in bars:
        raise SystemExit("no plans or no SPY bars: run swing_backtest first")
    records = load_records(args.records) if args.records.is_dir() else []
    account_start = records[0]["date"] if records else bt.ACCOUNT_START
    days = sorted(day for day in bars[bt.BENCHMARK] if day >= plans[0]["tradeDate"])
    args.out.mkdir(parents=True, exist_ok=True)
    (args.out / "report.md").write_text(report(plans, bars, days, records, account_start), encoding="utf-8")
    print(f"saved {args.out / 'report.md'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

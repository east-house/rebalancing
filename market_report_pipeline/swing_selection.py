"""Is the trading report picking well? Each pick against what it could have picked instead (read only).

Why: in a falling market every pick loses, so a loss alone says nothing about the selection. Each
stage is set against its alternative on the same days:

* the report's candidates (about 12 a day) against SPY bought the same morning;
* the priority candidates (the five the trading page marks and the account buys) against the rest,
  and against five drawn at random from the same day's candidates (1,000 draws, fixed seed);
* the priority order itself (rank 1 against rank 5);
* the account replayed with the priority list built by other orders (swing_picks.ORDERS), under the
  current rules: the validation period on daily bars, the live period on the 5-minute records.

Price flow uses no trading rule: the open of the trade date to the close of the N-th session (the
trade date is the first), so a bad stop rule is not read as a bad pick. Periods are split at the
live account's first session, as in the backtest: validation (검증기간) before it, live (실증기간) from it.

Inputs are the backtest's plans.json and cached daily bars (every candidate's, see
swing_backtest.plan_tickers) and the research records; nothing is fetched or written outside
``--out``. Sessions are SPY's daily bar dates; nothing is converted.

  uv run --with-requirements requirements-market-report.txt python -m market_report_pipeline.swing_selection
"""

from __future__ import annotations

import argparse
import json
import random
import statistics
from dataclasses import dataclass
from pathlib import Path

from . import swing_account as swing
from . import swing_backtest as bt
from . import swing_groups
from . import swing_replay as replay
from .swing_analysis import CACHE_DIR as RECORDS_DIR
from .swing_analysis import load_records
from .swing_picks import ORDERS, PRIORITY_LIMIT, REPORT_ORDER, eligible, picked

OUTPUT_DIR = swing.PROJECT_ROOT / "data" / "results" / "swing-selection"
HEADING = "## 종목 선정 평가"
HORIZONS = (1, 5, 10)
#: The horizon every comparison below the price-flow table uses.
MAIN_HORIZON = 5
RANDOM_DRAWS = 1_000
RANDOM_SEED = 20261217
#: Percentile of the random draws the priority picks must reach: above the median is "better than
#: random", under the lower quartile "worse than random".
BETTER_PERCENTILE, WORSE_PERCENTILE = 0.5, 0.25
#: Fewer trade dates than this in a period and its comparisons are only listed, not judged.
MIN_DAYS = 20


@dataclass(frozen=True)
class Pick:
    day: str
    ticker: str
    priority: bool
    rank: int | None
    pickable: bool
    setup: str
    state: str
    #: horizon -> (return, return − SPY's over the same sessions); a horizon not yet reached is absent.
    returns: dict[int, tuple[float, float]]


def _window(bars: dict[str, dict[str, list]], ticker: str, days: list[str], index: int, horizon: int
            ) -> float | None:
    if index + horizon - 1 >= len(days):
        return None
    series = bars.get(ticker) or {}
    first, last = series.get(days[index]), series.get(days[index + horizon - 1])
    if not first or not last or not first[1]:
        return None
    return last[4] / first[1] - 1


def picks(plans: list[dict], bars: dict[str, dict[str, list]], days: list[str]) -> list[Pick]:
    """Every candidate of every plan with its price flow after the trade date's open."""

    position = {day: index for index, day in enumerate(days)}
    out = []
    for plan in plans:
        day = plan["tradeDate"]
        if day not in position:
            continue
        index = position[day]
        ranks = {item["ticker"]: rank for rank, item in enumerate(plan["candidates"], start=1)}
        state = ((plan.get("research") or {}).get("market") or {}).get("state") or "—"
        spy = {h: _window(bars, bt.BENCHMARK, days, index, h) for h in HORIZONS}
        for row in (plan.get("research") or {}).get("universe") or []:
            ticker = row.get("ticker")
            if not ticker or day not in (bars.get(ticker) or {}):
                continue
            returns = {}
            for h in HORIZONS:
                value = _window(bars, ticker, days, index, h)
                if value is not None and spy[h] is not None:
                    returns[h] = (value, value - spy[h])
            out.append(Pick(day, ticker, ticker in ranks, ranks.get(ticker), eligible(row), row.get("setup") or "—",
                            state, returns))
    return out


def _mean(values: list[float]) -> float | None:
    return statistics.fmean(values) if values else None


def _cells(group: list[Pick]) -> str:
    cells = [bt._pct(_mean([p.returns[h][0] for p in group if h in p.returns])) for h in HORIZONS]
    main = [p.returns[MAIN_HORIZON] for p in group if MAIN_HORIZON in p.returns]
    beat = f"{sum(1 for _, excess in main if excess > 0) / len(main) * 100:.0f}%" if main else "—"
    return f"{len(group)} | {' | '.join(cells)} | {bt._pct(_mean([excess for _, excess in main]))} | {beat}"


def random_test(group: list[Pick], *, pickable_only: bool) -> tuple[float, float, float, int] | None:
    """(priority mean, median of random means, share of random means below the priority mean, days) at
    MAIN_HORIZON: each day as many random picks as it had priority picks, from that day's candidates."""

    by_day: dict[str, list[Pick]] = {}
    for pick in group:
        if MAIN_HORIZON in pick.returns and (pick.pickable or not pickable_only):
            by_day.setdefault(pick.day, []).append(pick)
    days = [(sum(p.priority for p in rows), [p.returns[MAIN_HORIZON][0] for p in rows]) for rows in by_day.values()]
    days = [(k, pool) for k, pool in days if 0 < k <= len(pool)]
    actual = [p.returns[MAIN_HORIZON][0] for rows in by_day.values() for p in rows if p.priority]
    if not days or not actual:
        return None
    rng = random.Random(RANDOM_SEED)
    draws = [statistics.fmean([value for k, pool in days for value in rng.sample(pool, k)]) for _ in range(RANDOM_DRAWS)]
    mean = statistics.fmean(actual)
    return mean, statistics.median(draws), sum(1 for draw in draws if draw < mean) / len(draws), len(days)


def verdict(share: float, days: int) -> str:
    if days < MIN_DAYS:
        return f"표본 부족({days}일 < {MIN_DAYS}일)"
    if share >= BETTER_PERCENTILE:
        return "무작위보다 나음"
    return "무작위보다 못함" if share < WORSE_PERCENTILE else "무작위와 비슷"


def _split(rows: list[Pick], account_start: str) -> list[tuple[str, list[Pick]]]:
    return [("검증기간", [p for p in rows if p.day < account_start]), ("실증기간", [p for p in rows if p.day >= account_start])]


def _span(group: list[Pick]) -> str:
    days = sorted({p.day for p in group})
    return f"{days[0]} ~ {days[-1]}, {len(days)}일" if days else "없음"


def flow_section(periods: list[tuple[str, list[Pick]]]) -> list[str]:
    head = " | ".join(f"{h}거래일째" for h in HORIZONS)
    lines = ["### 1. 가격 흐름 (매매 규칙 없이, 첫날 시가 → N거래일째 종가)", "",
             f"| 기간 | 구분 | 후보 수 | {head} | {MAIN_HORIZON}거래일 SPY 대비 | SPY보다 나은 비율 |",
             "|---|---|---:|" + "---:|" * len(HORIZONS) + "---:|---:|"]
    for label, group in periods:
        for name, part in (("후보 전체", group), ("우선 후보", [p for p in group if p.priority]),
                           ("나머지 후보", [p for p in group if not p.priority])):
            lines.append(f"| {label} | {name} | {_cells(part)} |")
    return lines


def random_section(periods: list[tuple[str, list[Pick]]]) -> list[str]:
    lines = ["", f"### 2. 무작위 비교 ({MAIN_HORIZON}거래일, 날마다 우선 후보 수만큼 같은 날 후보에서 {RANDOM_DRAWS:,}번 무작위로 뽑기)", "",
             "| 기간 | 뽑는 범위 | 우선 후보 평균 | 무작위 중간값 | 무작위보다 나은 비율 | 판정 |", "|---|---|---:|---:|---:|---|"]
    for label, group in periods:
        for name, only in (("후보 전체", False), ("매수 가능한 셋업만", True)):
            result = random_test(group, pickable_only=only)
            if result is None:
                lines.append(f"| {label} | {name} | — | — | — | 데이터 없음 |")
                continue
            mean, median, share, days = result
            lines.append(f"| {label} | {name} | {bt._pct(mean)} | {bt._pct(median)} | {share * 100:.0f}% | {verdict(share, days)} |")
    return lines


def _breakdown(title: str, periods: list[tuple[str, list[Pick]]], key) -> list[str]:
    lines = ["", title, "", "| 기간 | 구분 | 우선 후보 (수) | 나머지 후보 (수) |", "|---|---|---:|---:|"]
    for label, group in periods:
        for value in sorted({key(p) for p in group}, key=str):
            part = [p for p in group if key(p) == value and MAIN_HORIZON in p.returns]
            cells = [[p.returns[MAIN_HORIZON][1] for p in part if p.priority == flag] for flag in (True, False)]
            lines.append(f"| {label} | {value} | " + " | ".join(f"{bt._pct(_mean(c))} ({len(c)})" for c in cells) + " |")
    return lines


def rank_section(periods: list[tuple[str, list[Pick]]]) -> list[str]:
    head = " | ".join(f"{rank}순위" for rank in range(1, PRIORITY_LIMIT + 1))
    lines = ["", f"### 3. 우선 순위별 ({MAIN_HORIZON}거래일 SPY 대비, 괄호는 수)", "",
             f"| 기간 | {head} |", "|---|" + "---:|" * PRIORITY_LIMIT]
    for label, group in periods:
        cells = []
        for rank in range(1, PRIORITY_LIMIT + 1):
            values = [p.returns[MAIN_HORIZON][1] for p in group if p.rank == rank and MAIN_HORIZON in p.returns]
            cells.append(f"{bt._pct(_mean(values))} ({len(values)})")
        lines.append(f"| {label} | {' | '.join(cells)} |")
    return lines


def reproduces(plans: list[dict]) -> tuple[int, int]:
    """(plans whose priority list the mirrored report order rebuilds exactly, plans)."""

    same = sum(1 for plan in plans
               if [i["ticker"] for i in picked(plan, REPORT_ORDER)] == [i["ticker"] for i in plan["candidates"]])
    return same, len(plans)


def _live(variant: bt.Variant, plans: list[dict], records: list[dict]) -> tuple[float, set] | None:
    if not records:
        return None
    account, curve, _ = replay.simulate(variant, {plan["tradeDate"]: plan for plan in plans}, records)
    return curve[-1][1] / swing.INITIAL_CASH - 1, replay._buys(account)


def _daily(variant: bt.Variant, plans: list[dict], bars: dict, span: list[str]) -> tuple[float, set] | None:
    run = bt._run_span(variant, plans, bars, span)
    if run is None:
        return None
    return run[0], {(trip.entry_date, trip.ticker) for trip in run[1]}


def order_section(plans: list[dict], bars: dict, days: list[str], records: list[dict], account_start: str) -> list[str]:
    """The current rules with the priority list built by each order, beside the report's own list."""

    same, total = reproduces(plans)
    validation = [day for day in days if day < account_start]
    lines = ["", "### 5. 고르는 순서별 계좌 재현 (현재 계좌 규칙, 리포트 필터는 그대로, 순서만 바꿔 앞 5개)", "",
             f"- 리포트 순서 재현 일치: {same}/{total}일 (다르면 아래 대안 비교를 믿기 어렵습니다)",
             "- 검증기간은 일봉, 실증기간은 매일 기록한 5분봉. 칸: 수익률 · 매수 수, 괄호는 리포트와 다른 매수 수", "",
             "| 고르는 순서 | 검증기간 | 리포트보다 | 실증기간 | 리포트보다 |", "|---|---:|---:|---:|---:|"]
    base = {"daily": _daily(bt.CURRENT_RULES, plans, bars, validation), "live": _live(bt.CURRENT_RULES, plans, records)}
    for order in ("", *[name for name in ORDERS if name != REPORT_ORDER]):
        variant = bt.Variant(f"{bt.CURRENT} · {order or '리포트 우선 후보'}", pick=order)
        cells = []
        for kind, result in (("daily", _daily(variant, plans, bars, validation)), ("live", _live(variant, plans, records))):
            ref = base[kind]
            if result is None or ref is None:
                cells += ["—", "—"]
                continue
            cells += [f"{bt._pct(result[0])} · {len(result[1])} ({len(result[1] ^ ref[1])})",
                      "—" if not order else f"{(result[0] - ref[0]) * 100:+.2f}%p"]
        lines.append(f"| {order or '리포트 우선 후보 (지금)'} | {' | '.join(cells)} |")
    return lines


def summary(periods: list[tuple[str, list[Pick]]]) -> list[str]:
    lines = []
    for label, group in periods:
        result = random_test(group, pickable_only=False)
        main = [p.returns[MAIN_HORIZON][1] for p in group if MAIN_HORIZON in p.returns]
        if result is None:
            lines.append(f"- {label}: 데이터 없음")
            continue
        mean, median, share, days = result
        states = sorted({p.state for p in group})
        lines.append(f"- {label} ({_span(group)}, 시장 상태 {len(states)}가지): 후보 전체 {MAIN_HORIZON}거래일 SPY 대비 "
                     f"{bt._pct(_mean(main))} · 우선 후보 {bt._pct(mean)} vs 무작위 중간 {bt._pct(median)} "
                     f"→ **{verdict(share, days)}** (무작위의 {share * 100:.0f}%보다 나음)")
    return lines


def report(plans: list[dict], bars: dict, days: list[str], records: list[dict], account_start: str,
           groups: list[dict] | None = None, others: dict[int, list[dict]] | None = None) -> str:
    periods = _split(picks(plans, bars, days), account_start)
    lines = [f"{HEADING} (계좌 시작 {account_start} 기준: 검증기간 {_span(periods[0][1])} · 실증기간 {_span(periods[1][1])})", "",
             "리포트가 고른 종목을 그날 고를 수 있었던 다른 선택과 비교합니다. 하락장에서는 무엇을 골라도 손실이므로, "
             "'무작위로 고른 것보다 나은가'로 선정 능력만 봅니다. 가격 흐름은 손절·익절 없이 계산해 매매 규칙의 영향을 뺐습니다.", "",
             *summary(periods), "", *flow_section(periods), *random_section(periods), *rank_section(periods),
             *_breakdown(f"### 4. 시장 상태별 ({MAIN_HORIZON}거래일 SPY 대비, 괄호는 수)", periods, lambda p: p.state),
             *_breakdown(f"#### 셋업별 ({MAIN_HORIZON}거래일 SPY 대비, 괄호는 수)", periods, lambda p: p.setup),
             *order_section(plans, bars, days, records, account_start),
             *pool_sections(plans, others or {}, groups or [], bars, days, account_start)]
    return "\n".join(lines) + "\n"


# --------------------------------------------------------------------------------------------
# How the report builds its candidate pool: group ranking, number of groups, leader per group

TOP_GROUPS = 3
RANK_BUCKETS = (("1위", 1, 1), ("2위", 2, 2), ("3위", 3, 3), ("4~6위", 4, 6), ("7위~", 7, 99))


def group_rows(groups: list[dict], bars: dict, days: list[str]) -> list[dict]:
    """Each group's ETF over MAIN_HORIZON from each report's trade date: {day, scope, rank, excess}."""

    position = {day: index for index, day in enumerate(days)}
    out = []
    for entry in groups:
        index = position.get(entry["tradeDate"])
        spy = None if index is None else _window(bars, bt.BENCHMARK, days, index, MAIN_HORIZON)
        if spy is None:
            continue
        for row in entry["groups"]:
            value = _window(bars, row["etf"], days, index, MAIN_HORIZON) if row.get("etf") else None
            if value is not None:
                out.append({"day": entry["tradeDate"], "scope": row["scope"], "rank": row["rank"], "excess": value - spy})
    return out


def _spearman(pairs: list[tuple[float, float]]) -> float | None:
    """Rank correlation of (−rank, return): above 0 when better-ranked groups did better."""

    if len(pairs) < 3:
        return None

    def ranks(values: list[float]) -> list[float]:
        order = sorted(range(len(values)), key=values.__getitem__)
        out = [0.0] * len(values)
        for place, index in enumerate(order):
            out[index] = float(place)
        return out

    a, b = ranks([-rank for rank, _ in pairs]), ranks([value for _, value in pairs])
    mean = (len(pairs) - 1) / 2
    cov = sum((x - mean) * (y - mean) for x, y in zip(a, b))
    var = sum((x - mean) ** 2 for x in a)
    return cov / var if var else None


def ranking_verdict(gap: float | None, corr: float | None, days: int) -> str:
    if days < MIN_DAYS:
        return f"표본 부족({days}일 < {MIN_DAYS}일)"
    if gap is None or corr is None:
        return "데이터 없음"
    if gap > 0 and corr > 0:
        return "순위가 맞음(상위 그룹이 나음)"
    return "순위가 반대로 작동" if gap < 0 and corr < 0 else "순위 효과 불분명"


def ranking_section(rows: list[dict], account_start: str) -> list[str]:
    head = " | ".join(label for label, _, _ in RANK_BUCKETS)
    lines = ["", f"### 6. 후보군 만들기 ① 그룹 순위 (그룹 대표 ETF의 {MAIN_HORIZON}거래일 SPY 대비, 괄호는 수)", "",
             f"리포트는 상위 {TOP_GROUPS}개 그룹에서 후보를 뽑습니다. 순위가 높은 그룹이 실제로 나았는지 봅니다. 순위 상관은 날마다 계산한 평균(+면 순위가 맞음).", "",
             f"| 기간 | 범위 | {head} | 상위 {TOP_GROUPS} − 나머지 | 순위 상관 | 판정 |", "|---|---|" + "---:|" * (len(RANK_BUCKETS) + 2) + "---|"]
    for label, part in (("검증기간", [r for r in rows if r["day"] < account_start]), ("실증기간", [r for r in rows if r["day"] >= account_start])):
        for scope, name in (("sector", "섹터"), ("theme", "테마")):
            group = [r for r in part if r["scope"] == scope]
            cells = [f"{bt._pct(_mean([r['excess'] for r in group if low <= r['rank'] <= high]))} "
                     f"({sum(1 for r in group if low <= r['rank'] <= high)})" for _, low, high in RANK_BUCKETS]
            top, rest = _mean([r["excess"] for r in group if r["rank"] <= TOP_GROUPS]), _mean([r["excess"] for r in group if r["rank"] > TOP_GROUPS])
            gap = None if top is None or rest is None else top - rest
            by_day: dict[str, list[tuple[float, float]]] = {}
            for r in group:
                by_day.setdefault(r["day"], []).append((r["rank"], r["excess"]))
            corrs = [c for c in (_spearman(pairs) for pairs in by_day.values()) if c is not None]
            corr = _mean(corrs)
            lines.append(f"| {label} | {name} | {' | '.join(cells)} | {bt._pct(gap)} | {'—' if corr is None else f'{corr:+.2f}'} | "
                         f"{ranking_verdict(gap, corr, len(by_day))} |")
    return lines


def group_count_section(base: list[dict], others: dict[int, list[dict]], bars: dict, days: list[str], account_start: str) -> list[str]:
    """The pool drawn from 2/3/4/5 top groups: its candidates' price flow and the account (daily bars, current rules)."""

    sets = dict(sorted({TOP_GROUPS: base, **others}.items()))
    lines = ["", "### 7. 후보군 만들기 ② 그룹 수 (상위 몇 개 그룹에서 뽑을지, 일봉)", "",
             f"- 지금은 상위 {TOP_GROUPS}개. 계좌는 현재 규칙, 우선 후보는 리포트 방식 그대로. 실증기간도 일봉입니다"
             f"(5분봉 기록은 상위 {TOP_GROUPS}개 그룹 후보만 있어 다른 그룹 수는 5분봉으로 재현할 수 없음).", "",
             f"| 그룹 수 | 기간 | 하루 후보 | 후보 전체 {MAIN_HORIZON}거래일 SPY 대비 | 우선 후보 {MAIN_HORIZON}거래일 SPY 대비 | 계좌 수익률 · 매수 (지금과 다른 매수) | 지금보다 |",
             "|---:|---|---:|---:|---:|---:|---:|"]
    spans = {"검증기간": [day for day in days if day < account_start], "실증기간": [day for day in days if day >= account_start]}
    reference = {label: _daily(bt.CURRENT_RULES, base, bars, span) for label, span in spans.items()}
    for count, plans in sets.items():
        flows = _split(picks(plans, bars, days), account_start)
        for (label, group), span in zip(flows, spans.values()):
            in_span = [plan for plan in plans if span and span[0] <= plan["tradeDate"] <= span[-1]]
            per_day = _mean([len((plan.get("research") or {}).get("universe") or []) for plan in in_span])
            run, ref = _daily(bt.CURRENT_RULES, plans, bars, span), reference[label]
            main = [p.returns[MAIN_HORIZON][1] for p in group if MAIN_HORIZON in p.returns]
            prio = [p.returns[MAIN_HORIZON][1] for p in group if p.priority and MAIN_HORIZON in p.returns]
            account = "—" if run is None or ref is None else f"{bt._pct(run[0])} · {len(run[1])} ({len(run[1] ^ ref[1])})"
            gap = "—" if run is None or ref is None or count == TOP_GROUPS else f"{(run[0] - ref[0]) * 100:+.2f}%p"
            mark = f"**{count}** (지금)" if count == TOP_GROUPS else str(count)
            lines.append(f"| {mark} | {label} | {'—' if per_day is None else f'{per_day:.1f}'} | {bt._pct(_mean(main))} | "
                         f"{bt._pct(_mean(prio))} | {account} | {gap} |")
    return lines


def leader_rows(groups: list[dict], bars: dict, days: list[str]) -> list[dict]:
    """Each group leader against its own group's ETF over MAIN_HORIZON: {day, rank, gap}."""

    position = {day: index for index, day in enumerate(days)}
    out = []
    for entry in groups:
        index = position.get(entry["tradeDate"])
        if index is None:
            continue
        etf = {(row["scope"], row["group"]): row.get("etf") for row in entry["groups"]}
        for leader in entry["leaders"]:
            proxy = etf.get((leader["scope"], leader["group"]))
            mine = _window(bars, leader["ticker"], days, index, MAIN_HORIZON)
            theirs = _window(bars, proxy, days, index, MAIN_HORIZON) if proxy and proxy != leader["ticker"] else None
            if mine is not None and theirs is not None:
                out.append({"day": entry["tradeDate"], "rank": leader["rank"], "gap": mine - theirs})
    return out


def leader_verdict(mean: float | None, share: float, days: int) -> str:
    if days < MIN_DAYS:
        return f"표본 부족({days}일 < {MIN_DAYS}일)"
    if mean is None:
        return "데이터 없음"
    if mean > 0 and share >= 0.5:
        return "주도 종목이 그룹 ETF보다 나음"
    return "주도 종목이 그룹 ETF보다 못함" if mean < 0 and share < 0.5 else "그룹 ETF와 비슷"


def leader_section(rows: list[dict], account_start: str) -> list[str]:
    lines = ["", f"### 8. 후보군 만들기 ③ 주도 종목 고르기 (주도 종목 − 자기 그룹 ETF, {MAIN_HORIZON}거래일)", "",
             "리포트는 그룹마다 주도 점수 1위 종목을 후보로 씁니다. 그 종목이 그룹 ETF를 사는 것보다 나았는지 봅니다"
             "(그룹의 다른 구성 종목과의 비교는 리포트에 구성 종목 목록이 없어 할 수 없습니다).", "",
             "| 기간 | 그룹 | 수 | 평균 차이 | ETF보다 나은 비율 | 판정 |", "|---|---|---:|---:|---:|---|"]
    for label, part in (("검증기간", [r for r in rows if r["day"] < account_start]), ("실증기간", [r for r in rows if r["day"] >= account_start])):
        for name, group in ((f"상위 {TOP_GROUPS}개 (후보군)", [r for r in part if r["rank"] <= TOP_GROUPS]),
                            (f"{TOP_GROUPS + 1}위 이하", [r for r in part if r["rank"] > TOP_GROUPS])):
            mean = _mean([r["gap"] for r in group])
            share = sum(1 for r in group if r["gap"] > 0) / len(group) if group else 0.0
            days = len({r["day"] for r in group})
            lines.append(f"| {label} | {name} | {len(group)} | {bt._pct(mean)} | {share * 100:.0f}% | {leader_verdict(mean, share, days)} |")
    return lines


def pool_sections(plans: list[dict], others: dict[int, list[dict]], groups: list[dict], bars: dict, days: list[str],
                  account_start: str) -> list[str]:
    if not groups:
        return ["", "### 6~8. 후보군 만들기", "", "- 그룹 데이터(groups.json)가 없습니다: swing_backtest를 --download로 먼저 실행하세요."]
    return [*ranking_section(group_rows(groups, bars, days), account_start),
            *group_count_section(plans, others, bars, days, account_start),
            *leader_section(leader_rows(groups, bars, days), account_start)]


def load_cached_bars(folder: Path) -> dict[str, dict[str, list]]:
    bars = {}
    for path in sorted(folder.glob("*.json")):
        cached = json.loads(path.read_text(encoding="utf-8"))
        bars[path.stem.replace("_", "^")] = dict(cached.get("bars") or {})
    return bars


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
    groups = [entry for entry in swing_groups.load(args.dir) if entry["tradeDate"] >= start]
    others = {count: [plan for plan in json.loads(path.read_text(encoding="utf-8")) if plan["tradeDate"] >= start]
              for count in bt.GROUP_COUNTS if (path := bt.group_plans_path(args.dir, count)).exists()}
    (args.out / "report.md").write_text(report(plans, bars, days, records, account_start, groups, others), encoding="utf-8")
    print(f"saved {args.out / 'report.md'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

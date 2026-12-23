"""Account-level replay of the live research records under every rule set (read only).

Why: each session's research record keeps the 5-minute bars of every candidate the trading report
had (bought or not, tracked for 20 sessions), so the account can be run again from its first
session under any rule set on the very data it traded. The difference between two rule sets over
the same records is then the effect of the rules alone. This is what the daily review judges a
rule change by first; the daily-bar backtest (swing_backtest) checks the longer history before the
account started.

How: the same rule sets as the backtest (swing_backtest.VARIANTS, so a hypothesis is one line in one
place), the account's own functions (``swing_account.buy`` / ``apply_bar`` / ``settle``) and the
account's own order of events: buys at the open of the session's first regular 5-minute bar
(the entry bar itself is not checked), then every regular bar in time order across tickers, then
the daily rules at the last regular close. The plans (candidates in the report's order, size guide,
market state) come from the backtest's plans.json, built from the same market-report bundles the
account reads. Live runs that bought late (after the first bar) are listed under the accuracy check.

Nothing here writes to R2, the account or any report. Session dates are the records' own ``date``
and their ``session`` open/close (XNYS, from swing_account); nothing is converted.

  uv run --with-requirements requirements-market-report.txt python -m market_report_pipeline.swing_replay
"""

from __future__ import annotations

import argparse
import json
from datetime import datetime
from pathlib import Path

import pandas as pd

from . import swing_account as swing
from . import swing_backtest as bt
from .report_time import market_calendar
from .swing_analysis import CACHE_DIR as RECORDS_DIR
from .swing_analysis import load_records

OUTPUT_DIR = swing.PROJECT_ROOT / "data" / "results" / "swing-replay"
PLANS_PATH = bt.CACHE_DIR / "plans.json"
HEADING = "## 기록 재현"
#: A rule set must buy at least this many (session, ticker) pairs the current rules do not (or the
#: reverse) before its result is read as more than chance.
MIN_CHANGED_BUYS = 10
#: A rule must itself buy at least this share of the current rules' buys (user, 2026-12-17): a rule that
#: wins by not trading through a falling stretch is not an improvement the account can live on.
MIN_BUY_SHARE = 0.5
#: The replay of the account's own rule history may miss the account by this much before the
#: table is flagged as unreliable.
ACCURACY_TOLERANCE = 0.005
#: Once the records are longer than this, each rule set is also run fresh over the latest this many
#: sessions, so years of history cannot hide a rule that stopped working.
RECENT_SESSIONS = 60


def _stamp(text: str) -> float:
    return datetime.fromisoformat(text.replace("Z", "+00:00")).timestamp()


def regular_bars(record: dict) -> dict[str, list[list]]:
    """Each ticker's regular-session 5-minute bars (09:30-16:00 New York, early closes included)."""

    session = record.get("session") or {}
    if not session.get("open") or not session.get("close"):
        return {}
    start, end = _stamp(session["open"]), _stamp(session["close"])
    return {ticker: [bar[:5] for bar in series if start <= bar[0] < end]
            for ticker, series in (record.get("bars") or {}).items()}


def missing_sessions(records: list[dict]) -> list[str]:
    """XNYS sessions between the first and last record that have no record (their bars are unknown)."""

    if not records:
        return []
    days = {record["date"] for record in records}
    first, last = min(days), max(days)
    sessions = []
    for year in range(int(first[:4]), int(last[:4]) + 1):
        sessions += [stamp.strftime("%Y-%m-%d") for stamp in
                     market_calendar(year).sessions_in_range(pd.Timestamp(max(first, f"{year}-01-01")),
                                                             pd.Timestamp(min(last, f"{year}-12-31")))]
    return [day for day in sessions if day not in days]


def simulate(variant: bt.Variant, plans: dict[str, dict], records: list[dict]
             ) -> tuple[dict, list[tuple[str, float, float]], dict[tuple[str, str], dict]]:
    """The account run session by session on the records: (account, [(day, equity, invested)], entry notes)."""

    account = swing.new_account(records[0]["date"])
    groups: dict[str, str] = {}
    entries: dict[tuple[str, str], dict] = {}
    curve = []
    peak, paused = swing.INITIAL_CASH, 0
    for record in records:
        day, bars = record["date"], regular_bars(record)
        plan = plans.get(day)
        if plan is not None and not paused:
            # _open buys one second before the bar it is given: a bar one second after the first
            # regular bar's start buys at that bar's start, so apply_bar skips the entry bar, as live.
            opening = {ticker: {day: [series[0][0] + 1, *series[0][1:5]]} for ticker, series in bars.items() if series}
            account = bt._open(account, plan, day, opening, variant, groups, entries)
        exits = bt.day_exits(variant, day, plan)
        held = {position["ticker"] for position in account["positions"]}
        for _, ticker, bar in sorted((bar[0], ticker, bar) for ticker in held for bar in bars.get(ticker, [])):
            account = swing.apply_bar(account, ticker, bar, day, exits)
        closes = {position["ticker"]: (bars[position["ticker"]][-1][0] + swing.BAR_SECONDS, bars[position["ticker"]][-1][4])
                  for position in account["positions"] if bars.get(position["ticker"])}
        account = swing.settle(account, day, closes, exits)
        account = bt.time_stop(bt.rules_on(variant, day), account, day, closes)
        invested = sum(position["shares"] * position["lastPrice"] for position in account["positions"])
        curve.append((day, account["cash"] + invested, invested))
        peak, paused = bt._guard(bt.rules_on(variant, day), peak, paused, curve[-1][1])
    return account, curve, entries


def _buys(account: dict) -> set[tuple[str, str]]:
    return {(trade["date"], trade["ticker"]) for trade in account["trades"] if trade["side"] == "BUY"}


def _sells(account: dict) -> set[tuple[str, str, str, float]]:
    return {(trade["date"], trade["ticker"], trade["reason"], round(trade["price"], 2))
            for trade in account["trades"] if trade["side"] == "SELL"}


def changed_trades(variant: bt.Variant, account: dict, current: dict) -> int:
    """Evidence against the current rules: buys that differ, or, for a rule whose take-profit
    differs from the current rules', the larger of that and the sells that differ."""

    buys = len(_buys(account) ^ _buys(current))
    if (variant.exits, variant.phase_exits) == (bt.CURRENT_RULES.exits, bt.CURRENT_RULES.phase_exits):
        return buys
    return max(buys, len(_sells(account) ^ _sells(current)))


def accuracy(records: list[dict], account: dict) -> list[str]:
    """Where the replay of the account's own rule history bought otherwise than the account did."""

    replayed = {(trade["date"], trade["ticker"]): trade for trade in account["trades"] if trade["side"] == "BUY"}
    actual: dict[tuple[str, str], dict] = {}
    for record in records:
        for trade in (record.get("account") or {}).get("trades") or []:
            if trade["side"] == "BUY" and trade["date"] == record["date"]:
                actual[(trade["date"], trade["ticker"])] = trade
    issues = []
    for key in sorted(set(actual) | set(replayed)):
        live, again = actual.get(key), replayed.get(key)
        if again is None:
            issues.append(f"{key[0]} {key[1]}: 계좌는 매수, 재현은 매수 안 함")
        elif live is None:
            issues.append(f"{key[0]} {key[1]}: 재현은 매수, 계좌는 매수 안 함")
        elif abs(live["price"] - again["price"]) > 0.01 or live["shares"] != again["shares"]:
            issues.append(f"{key[0]} {key[1]}: 계좌 {live['shares']}주 @ {live['price']:,.2f} / 재현 {again['shares']}주 @ {again['price']:,.2f}"
                          + (" (계좌는 지연 매수)" if "지연" in live.get("reason", "") else ""))
    return issues


def _verdict(row: dict, current: dict) -> str:
    """Whether a rule set meets the replay's part of the adoption rule against the current rules."""

    if row["name"] == bt.CURRENT:
        return "기준(현재 규칙)"
    short = []
    if row["return"] <= current["return"]:
        short.append("수익률이 낫지 않음")
    if row["mdd"] < current["mdd"]:
        short.append("낙폭이 더 큼")
    if row["changed"] < MIN_CHANGED_BUYS:
        short.append(f"다른 거래 {row['changed']}건 < {MIN_CHANGED_BUYS}")
    if row["entries"] < current["entries"] * MIN_BUY_SHARE:
        short.append(f"매수 {row['entries']}건이 현재 규칙 {current['entries']}건의 {MIN_BUY_SHARE:.0%} 미만")
    if row.get("recent") is not None and row["recent"] < current["recent"]:
        short.append(f"최근 {RECENT_SESSIONS}세션 수익률이 낮음")
    return "기준 충족" if not short else "미충족: " + ", ".join(short)


def rows(plans: dict[str, dict], records: list[dict]) -> tuple[list[dict], dict[str, dict]]:
    """One summary row per rule set, and each rule set's final account."""

    results, accounts = [], {}
    for variant in bt.VARIANTS:
        account, curve, entries = simulate(variant, plans, records)
        # The starting cash is the first peak, as for the live account below.
        equity = [swing.INITIAL_CASH, *(value for _, value, _ in curve)]
        s = bt.summarize(bt.round_trips(variant, account, entries))
        accounts[variant.name] = account
        results.append({"name": variant.name, "return": equity[-1] / swing.INITIAL_CASH - 1, "mdd": bt.max_drawdown(equity),
                        "buys": s["count"], "win": s["win"], "pf": s["pf"], "mean": s["mean"]})
    recent = records[-RECENT_SESSIONS:] if len(records) > RECENT_SESSIONS else []
    for row, variant in zip(results, bt.VARIANTS):
        row["entries"] = len(_buys(accounts[row["name"]]))
        row["changed"] = changed_trades(variant, accounts[row["name"]], accounts[bt.CURRENT])
        row["recent"] = _final_return(variant, plans, recent) if recent else None
    return results, accounts


def _final_return(variant: bt.Variant, plans: dict[str, dict], records: list[dict]) -> float:
    _, curve, _ = simulate(variant, plans, records)
    return curve[-1][1] / swing.INITIAL_CASH - 1


def _actual(records: list[dict]) -> tuple[float | None, float | None]:
    equity = [value for value in (bt._account_equity(record) for record in records) if value is not None]
    if not equity:
        return None, None
    return equity[-1] / swing.INITIAL_CASH - 1, bt.max_drawdown([swing.INITIAL_CASH, *equity])


def report(plans: dict[str, dict], records: list[dict]) -> str:
    records = sorted(records, key=lambda record: record["date"])
    first, last = records[0]["date"], records[-1]["date"]
    lines = [f"{HEADING}: 실증기간 (5분봉, 계좌 단위: {first} 계좌 시작 ~ {last}, 기록 {len(records)}세션)", "",
             "매일 기록(후보 전체의 5분봉)으로 계좌를 첫 세션부터 규칙마다 다시 돌린 결과입니다. 데이터와 계산 함수가 같으므로 "
             "'현재 규칙' 줄과의 차이가 곧 규칙의 효과입니다.",
             f"판단 기준(재현 부분): 현재 규칙보다 수익률이 높고, 최대 낙폭이 크지 않고, 현재 규칙과 다른 매수가 {MIN_CHANGED_BUYS}건 이상(익절 방식이 다른 규칙은 다른 매도도 셈), "
             f"매수 건수가 현재 규칙의 {MIN_BUY_SHARE:.0%} 이상(매매를 멈춰서 이기는 규칙 제외)"
             f"(기록이 {RECENT_SESSIONS}세션을 넘으면 최근 {RECENT_SESSIONS}세션 수익률도 낮지 않아야 함). "
             "검증기간(계좌 시작 전, 일봉 백테스트 10절)에서 크게 나빠지지 않는지는 별도로 봅니다."]
    if without := [record["date"] for record in records if record["date"] not in plans]:
        lines += ["", f"- 매매 리포트 계획이 없는 세션(그날 매수 없이 보유만 처리): {', '.join(without)}"]
    if gaps := missing_sessions(records):
        lines += ["", f"- 기록이 없는 세션(가격을 몰라 손절·익절 확인 없이 건너뜀): {', '.join(gaps)}"]
    results, accounts = rows(plans, records)
    current = next(row for row in results if row["name"] == bt.CURRENT)
    actual_return, actual_mdd = _actual(records)
    windowed = current["recent"] is not None
    recent_head, recent_rule = (f" 최근 {RECENT_SESSIONS}세션 |", "---:|") if windowed else ("", "")
    lines += ["", f"| 규칙 | 수익률 | 최대 낙폭 |{recent_head} 매수 | 승률 | 거래당 평균 | 손익비(PF) | 현재 규칙과 다른 거래 | 현재 규칙보다 | 판단 |",
              f"|---|---:|---:|{recent_rule}---:|---:|---:|---:|---:|---:|---|"]
    if actual_return is not None:
        lines.append(f"| **실제 계좌** | {bt._pct(actual_return)} | {bt._pct(actual_mdd)} |{' — |' if windowed else ''} — | — | — | — | — | "
                     f"{(actual_return - current['return']) * 100:+.2f}%p | 참고 |")
    for row in results:
        win = "—" if row["win"] is None else f"{row['win'] * 100:.0f}%"
        recent_cell = f" {bt._pct(row['recent'])} |" if windowed else ""
        lines.append(f"| {row['name']} | {bt._pct(row['return'])} | {bt._pct(row['mdd'])} |{recent_cell} {row['buys']} | {win} | "
                     f"{bt._pct(row['mean'])} | {bt._num(row['pf'])} | {row['changed']} | "
                     f"{(row['return'] - current['return']) * 100:+.2f}%p | {_verdict(row, current)} |")
    history = next((variant.name for variant in bt.VARIANTS if variant.phases), None)
    lines += ["", "### 재현 정확도 (실제 계좌 이력 규칙 vs 실제 계좌)", ""]
    if history is not None and actual_return is not None:
        gap = next(row["return"] for row in results if row["name"] == history) - actual_return
        flag = "" if abs(gap) <= ACCURACY_TOLERANCE else f" — 차이가 {ACCURACY_TOLERANCE * 100:g}%p를 넘어 위 표를 그대로 믿기 어렵습니다"
        lines.append(f"- '{history}' 재현과 실제 계좌의 수익률 차이 {gap * 100:+.2f}%p{flag}")
        issues = accuracy(records, accounts[history])
        lines += [f"- 매수가 다른 곳 {len(issues)}건" + ("" if issues else " (모든 매수가 같음)"), *(f"  - {issue}" for issue in issues)]
    else:
        lines.append("- 비교할 실제 계좌 기록이 없습니다.")
    return "\n".join(lines) + "\n"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--records", type=Path, default=RECORDS_DIR, help="research records (swing_analysis --download)")
    parser.add_argument("--plans", type=Path, default=PLANS_PATH, help="swing plans (swing_backtest builds them)")
    parser.add_argument("--out", type=Path, default=OUTPUT_DIR)
    args = parser.parse_args(argv)
    records = load_records(args.records) if args.records.is_dir() else []
    if not records:
        raise SystemExit(f"no research records in {args.records}")
    if not args.plans.exists():
        raise SystemExit(f"no plans at {args.plans}: run swing_backtest first")
    plans = {plan["tradeDate"]: plan for plan in json.loads(args.plans.read_text(encoding="utf-8"))}
    args.out.mkdir(parents=True, exist_ok=True)
    (args.out / "report.md").write_text(report(plans, records), encoding="utf-8")
    print(f"saved {args.out / 'report.md'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

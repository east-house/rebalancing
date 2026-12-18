"""Take-profit comparison: the current account rules with other ways of taking profit (2026-12-17).

The account sells half at the report's first point, the rest at the nearer of the second point and the
MDD point, or at the close once it falls 3 ATR below its highest close after the first point; a
position that has not reached the first point in 10 sessions is sold. Each choice in EXIT_CHOICES
changes only that (swing_account.Exits) and is run on both periods, split at the account start:
the validation period on daily bars (swing_backtest), the live period on the account's own 5-minute
records (swing_replay), each from $10,000 and no positions, like every other comparison.

A choice that looks better here is not adopted from this table: the reviewer writes it as a
hypothesis (a Variant line with ``exits=``) and judges it by the replay's bar like any other rule.
Reads the backtest cache and the records; reads or converts no dates beyond each plan's tradeDate.

    python -m market_report_pipeline.swing_exits
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from . import swing_account as swing
from . import swing_backtest as bt
from . import swing_replay as replay
from .swing_analysis import CACHE_DIR as RECORDS_DIR
from .swing_analysis import load_records
from .swing_selection import load_cached_bars

HEADING = "## 익절 방식 비교"
OUTPUT_DIR = Path("data/results/swing-exits")
#: (name, exits). The first is the account's; the reviewer may add a choice (never change the first).
EXIT_CHOICES: tuple[tuple[str, swing.Exits], ...] = (
    ("지금 (1차 50% · 나머지 2차/MDD 중 가까운 쪽 · 추적 −3 ATR · 10거래일 1차 미도달 매도)", swing.EXITS),
    ("1차 익절가에서 전량 매도", swing.Exits(first_share=1.0)),
    ("1차 익절가를 70% 지점으로 앞당김", swing.Exits(target1_scale=0.7)),
    ("나머지는 2차 익절가만 (MDD 익절 없음)", swing.Exits(final=swing.FINAL_SECOND)),
    ("나머지는 목표 없이 추적 매도만", swing.Exits(final=swing.FINAL_NONE)),
    ("추적 매도 −2 ATR", swing.Exits(trail_atr=2.0)),
    ("추적 매도 −4 ATR", swing.Exits(trail_atr=4.0)),
    ("1차 미도달 매도 5거래일", swing.Exits(first_target_sessions=5)),
)
#: How a closed trade ended, by its last sell's reason.
ENDINGS = (("손절", "손절("), ("1차 익절 뒤 추적 매도", "추적 손절"), ("1차 익절에서 전량", "1차 익절"), ("2차·MDD 익절", "익절"),
           ("1차 미도달 매도", "1차 미도달"), ("최대 보유", "최대 보유"))


def variant_for(name: str, exits: swing.Exits) -> bt.Variant:
    return bt.Variant(f"{bt.CURRENT} · {name}", exits=exits) if exits != swing.EXITS else bt.CURRENT_RULES


def ending(trip: bt.RoundTrip) -> str:
    if not trip.finished:
        return "보유 중"
    last = trip.reasons.split(" / ")[-1]
    if last.startswith("추적 손절"):
        return "1차 익절 뒤 추적 매도"
    return next((label for label, key in ENDINGS if key in last), "기타")


def _live(variant: bt.Variant, plans: list[dict], records: list[dict]) -> tuple[float, list[bt.RoundTrip], dict] | None:
    if not records:
        return None
    account, curve, entries = replay.simulate(variant, {plan["tradeDate"]: plan for plan in plans}, records)
    return curve[-1][1] / swing.INITIAL_CASH - 1, bt.round_trips(variant, account, entries), account


def _cell(run, ref) -> tuple[str, str]:
    if run is None or ref is None:
        return "—", "—"
    return f"{bt._pct(run[0])} · {len(run[1])}", f"{(run[0] - ref[0]) * 100:+.2f}%p"


def choice_verdict(validation_gap: float | None, live_gap: float | None, changed: int) -> str:
    """Whether to write the choice up as a hypothesis (the replay's bar then decides)."""

    if validation_gap is None or live_gap is None:
        return "데이터 없음"
    if changed == 0:
        return "아직 시험 안 됨 (실증기간 다른 거래 0건)"
    if live_gap > 0 and validation_gap >= -0.01:
        return "가설로 올릴 만함" if changed >= replay.MIN_CHANGED_BUYS else f"관찰 (다른 거래 {changed}건 < {replay.MIN_CHANGED_BUYS})"
    return "지금보다 낫지 않음"


def choice_section(plans: list[dict], bars: dict, days: list[str], records: list[dict], account_start: str) -> list[str]:
    validation = [day for day in days if day < account_start]
    lines = ["", "### 1. 익절 방식별 계좌 (현재 계좌 규칙에서 익절만 바꿈)", "",
             "- 검증기간은 일봉(같은 날 손절과 익절이 다 닿으면 손절로 봄), 실증기간은 매일 기록한 5분봉. 칸: 수익률 · 거래 수",
             f"- '가설로 올릴 만함': 실증기간이 지금보다 높고, 지금과 다른 거래(매수 또는 매도) {replay.MIN_CHANGED_BUYS}건 이상, "
             "검증기간이 1%p 넘게 낮지 않음. 채택 여부는 가설로 올린 뒤 기록 재현의 기준으로 판단합니다.",
             "- '아직 시험 안 됨': 실증기간에 지금과 다른 거래가 한 건도 없어 실제 거래로는 아직 비교할 수 없음(검증기간 결과만 참고).", "",
             "| 익절 방식 | 검증기간 | 지금보다 | 실증기간 | 지금보다 | 다른 거래 | 판단 |", "|---|---:|---:|---:|---:|---:|---|"]
    base = (bt._run_span(bt.CURRENT_RULES, plans, bars, validation), _live(bt.CURRENT_RULES, plans, records))
    for name, exits in EXIT_CHOICES:
        variant = variant_for(name, exits)
        daily, live = bt._run_span(variant, plans, bars, validation), _live(variant, plans, records)
        (d_cell, d_gap), (l_cell, l_gap) = _cell(daily, base[0]), _cell(live, base[1])
        if exits == swing.EXITS:
            lines.append(f"| **{name}** | {d_cell} | — | {l_cell} | — | — | 기준 |")
            continue
        changed = replay.changed_trades(variant, live[2], base[1][2]) if live and base[1] else 0
        verdict = choice_verdict(None if daily is None or base[0] is None else daily[0] - base[0][0],
                                 None if live is None or base[1] is None else live[0] - base[1][0], changed)
        lines.append(f"| {name} | {d_cell} | {d_gap} | {l_cell} | {l_gap} | {changed} | {verdict} |")
    return lines


def ending_section(plans: list[dict], bars: dict, days: list[str], records: list[dict], account_start: str) -> list[str]:
    """How the current rules' trades ended, per period: where the profit and the loss come from."""

    validation = [day for day in days if day < account_start]
    runs = (("검증기간", bt._run_span(bt.CURRENT_RULES, plans, bars, validation)), ("실증기간", _live(bt.CURRENT_RULES, plans, records)))
    labels = [label for label, _ in ENDINGS] + ["기타", "보유 중"]
    lines = ["", "### 2. 지금 규칙의 거래가 어떻게 끝났나 (마지막 매도 이유, 수 · 거래당 평균)", "",
             "| 끝난 방식 | " + " | ".join(label for label, _ in runs) + " |", "|---|" + "---:|" * len(runs)]
    for label in labels:
        cells = []
        for _, run in runs:
            group = [trip for trip in (run[1] if run else []) if ending(trip) == label]
            cells.append(f"{len(group)} · {bt._pct(sum(t.ret for t in group) / len(group))}" if group else "0")
        if any(cell != "0" for cell in cells):
            lines.append(f"| {label} | {' | '.join(cells)} |")
    return lines


def report(plans: list[dict], bars: dict, days: list[str], records: list[dict], account_start: str) -> str:
    lines = [f"{HEADING} (계좌 시작 {account_start} 기준: 검증기간 · 실증기간)", "",
             "지금 익절 규칙이 이익을 너무 일찍 자르거나 너무 오래 들고 있는지 봅니다. 매수는 그대로이고 매도만 바뀝니다.",
             *choice_section(plans, bars, days, records, account_start),
             *ending_section(plans, bars, days, records, account_start)]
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

from market_report_pipeline import swing_selection as sel
from market_report_pipeline.swing_picks import plan_item



def row(ticker, setup="추세 추종"):
    return {"ticker": ticker, "name": ticker, "kind": "종목", "setup": setup, "groupRank": 1, "return20d": 0.0, "warnings": [],
            "plan": {"entry": 100.0, "stop": 97.0, "stopBasis": "50일선", "stopPct": -0.03, "wide": False,
                     "targets": [{"atr": 2, "price": 104.0}, {"atr": 4, "price": 108.0}]}}


DAYS = [f"2026-10-{day:02d}" for day in (1, 2, 5, 6, 7, 8, 9, 12)]


def series(closes):
    """Daily bars opening at 100 on the first day and closing at each value."""
    return {day: [index, 100.0, 200.0, 1.0, close] for index, (day, close) in enumerate(zip(DAYS, closes))}


def plan(day, rows, priority, state="상승 집중"):
    by_ticker = {r["ticker"]: r for r in rows}
    return {"tradeDate": day, "sizeMultiplier": 1.0, "candidates": [plan_item(by_ticker[t]) for t in priority],
            "research": {"market": {"state": state, "eventGate": None}, "universe": rows}}


def test_price_flow_runs_from_the_trade_date_open_to_the_nth_close_against_spy():
    bars = {"SPY": series([101, 101, 101, 101, 102, 102, 102, 102]), "AAA": series([103, 103, 103, 103, 105, 105, 105, 105])}
    out = sel.picks([plan(DAYS[0], [row("AAA")], ["AAA"])], bars, DAYS)
    assert len(out) == 1 and out[0].priority and out[0].rank == 1
    assert abs(out[0].returns[1][0] - 0.03) < 1e-12 and abs(out[0].returns[1][1] - 0.02) < 1e-12
    assert abs(out[0].returns[5][0] - 0.05) < 1e-12 and abs(out[0].returns[5][1] - 0.03) < 1e-12
    assert 10 not in out[0].returns  # only 8 sessions


def test_the_random_draw_ranks_the_priority_picks_against_the_same_days_candidates():
    good = [sel.Pick(f"d{i}", "TOP", True, 1, True, "돌파", "상승 집중", {5: (0.05, 0.0)}) for i in range(25)]
    rest = [sel.Pick(f"d{i}", f"R{j}", False, None, True, "돌파", "상승 집중", {5: (-0.01 * j, 0.0)})
            for i in range(25) for j in range(1, 4)]
    mean, median, share, days = sel.random_test(good + rest, pickable_only=False)
    assert mean == 0.05 and median < mean and share == 1.0 and days == 25
    assert sel.verdict(share, days) == "무작위보다 나음"
    assert sel.verdict(0.1, days) == "무작위보다 못함" and sel.verdict(0.3, days) == "무작위와 비슷"
    assert sel.verdict(0.9, 4) == "표본 부족(4일 < 20일)"


def test_the_report_splits_periods_at_the_account_start_and_checks_it_rebuilds_the_report_order():
    rows = [row("AAA", "돌파"), row("BBB", "추세 추종")]
    flat = series([100] * len(DAYS))
    bars = {"SPY": flat, "AAA": flat, "BBB": flat}
    plans = [plan(DAYS[0], rows, ["AAA", "BBB"]), plan(DAYS[3], rows, ["AAA", "BBB"], state="조정")]
    text = sel.report(plans, bars, DAYS, [], DAYS[3])
    assert text.startswith(f"{sel.HEADING} (계좌 시작 {DAYS[3]} 기준: 검증기간 {DAYS[0]} ~ {DAYS[0]}, 1일 · 실증기간 {DAYS[3]} ~ {DAYS[3]}, 1일)")
    assert "- 리포트 순서 재현 일치: 2/2일" in text
    assert "| 리포트 우선 후보 (지금) |" in text and "| 그룹 순위 우선 |" in text
    assert sel.reproduces([plan(DAYS[0], rows, ["BBB", "AAA"])]) == (0, 1)

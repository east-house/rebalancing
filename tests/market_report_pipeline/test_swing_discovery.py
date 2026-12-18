from market_report_pipeline import swing_backtest as bt
from market_report_pipeline import swing_discovery as discovery

DAYS = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-07", "2026-12-08", "2026-12-09"]
ITEM = {"ticker": "AAA", "name": "Alpha", "kind": "종목", "setup": "눌림 매수", "reference": 100.0, "stop": 95.0,
        "stopBasis": "20일선", "atr": 2.5, "target1": 105.0, "target2": 110.0, "mddTarget": 108.0}


def plan(day, universe, candidates=(), state="조정"):
    return {"tradeDate": day, "sizeMultiplier": 1.0, "candidates": list(candidates),
            "research": {"market": {"state": state}, "universe": universe}}


def test_lean_splits_each_day_by_a_feature_and_averages_the_gap():
    rows = [{"ticker": t, "return20d": v} for t, v in (("A", 0.1), ("B", 0.2), ("C", 0.3), ("D", 0.4))]
    rel = {("d1", "A"): -0.02, ("d1", "B"): 0.0, ("d1", "C"): 0.02, ("d1", "D"): 0.04,
           ("d2", "A"): 0.01, ("d2", "B"): 0.01, ("d2", "C"): 0.0, ("d2", "D"): 0.0}
    result = discovery.lean([plan("d1", rows), plan("d2", rows)], rel, key=discovery.FEATURES[0][1])
    assert result.days == 2 and round(result.gap, 4) == 0.0150 and result.share == 0.5
    flagged = discovery.lean([plan("d1", [{**rows[0], "kind": "ETF"}, *rows[1:]])], rel, flag=discovery.FLAGS[0][1])
    assert round(flagged.gap, 4) == round(-0.02 - 0.02, 4)


def test_a_lead_needs_enough_live_days_one_direction_and_the_validation_period_to_agree():
    strong, weak = discovery.Lean(6, 0.02, 0.8), discovery.Lean(6, 0.02, 0.5)
    assert discovery.lean_verdict(discovery.Lean(4, 0.05, 1.0), strong, "높은 쪽").startswith("표본 부족")
    assert discovery.lean_verdict(weak, strong, "높은 쪽") == "뚜렷하지 않음"
    assert discovery.lean_verdict(strong, discovery.Lean(40, 0.01, 0.6), "높은 쪽") == "**새 가설 후보**: 높은 쪽 우선"
    assert discovery.lean_verdict(strong, discovery.Lean(40, -0.01, 0.4), "높은 쪽").startswith("실증기간에서만")
    assert "확인 불가" in discovery.lean_verdict(strong, discovery.Lean(3, 0.01, 0.6), "높은 쪽")
    assert discovery.lean_verdict(discovery.Lean(6, -0.02, 0.1), discovery.Lean(40, -0.01, 0.3), "높은 쪽") == "**새 가설 후보**: 반대쪽 우선"


def test_a_group_of_trades_is_a_lead_when_it_loses_and_the_validation_period_also_trails():
    losing, rest = [-0.03, -0.02, -0.04], [0.02, 0.01]
    assert discovery.bucket_verdict(losing[:2], rest, [], []).startswith("표본 부족")
    assert discovery.bucket_verdict([-0.005] * 3, rest, [], []) == "뚜렷하지 않음"
    assert discovery.bucket_verdict(losing, rest, [-0.01] * 3, [0.01] * 3) == "**새 가설 후보**: 이 묶음 매수 제외"
    assert discovery.bucket_verdict(losing, rest, [0.02] * 3, [0.01] * 3).startswith("실증기간에서만")


def test_skipped_candidates_get_the_account_s_own_reason():
    account = {"trades": [{"date": "2026-12-01", "ticker": "AAA", "side": "BUY", "shares": 10},
                          {"date": "2026-12-02", "ticker": "AAA", "side": "SELL", "shares": 10}]}
    assert discovery.holdings_at_open(account, "2026-12-02") == {"AAA"}
    assert discovery.holdings_at_open(account, "2026-12-03") == set()
    day = plan("2026-12-03", [])
    assert discovery.skip_reason(day, ITEM, 100.0, {"AAA"}) == "이미 보유 중"
    assert discovery.skip_reason(day, ITEM, 106.0, set()) == "매수가가 1차 익절가 위"
    assert discovery.skip_reason(plan("2026-12-17", [], state="하락 추세"), {**ITEM, "setup": "돌파"}, 100.0, set()) == "하락 추세에서 돌파 제외"
    assert discovery.missed_verdict([("d", "A", 0.05, 0.0)] * 3, [("d", "A", 0.01, 0.0)] * 3) == "**새 가설 후보**: 이 필터 완화"
    assert discovery.missed_verdict([("d", "A", 0.05, 0.0)] * 2, []).startswith("표본 부족")


def test_patterns_count_what_the_price_did_after_a_stop_and_a_take_profit():
    trades = [{"date": DAYS[0], "ticker": "AAA", "side": "BUY", "shares": 10, "price": 100.0, "reason": "장 시작 매수"},
              {"date": DAYS[1], "ticker": "AAA", "side": "SELL", "shares": 10, "price": 95.0, "reason": "손절(20일선)"}]
    bars = {"AAA": {DAYS[0]: [0, 100, 101, 99, 100], DAYS[1]: [0, 99, 99, 94, 95], DAYS[2]: [0, 96, 106, 96, 104]}}
    run = discovery.Run([], {"trades": trades}, {DAYS[0]: plan(DAYS[0], [], [ITEM])})
    assert discovery._recovered_after_stop(run, bars, DAYS) == [("AAA 12-02", True)]
    assert discovery._ran_on_after_sale(run, bars, DAYS) == []
    assert discovery._near_first_then_stopped(run, bars, DAYS) == [("AAA 12-02", False)]
    assert discovery._fell_on_day_one(run, bars, DAYS) == [("AAA 12-01", False)]
    assert discovery.pattern_verdict([("a", True)] * 2, []) == "아직 2건 < 3"
    assert discovery.pattern_verdict([("a", True)] * 3, [("b", True), ("b", False), ("b", False)]) == "**새 가설 후보**: 오른쪽 규칙을 시험"
    assert discovery.pattern_verdict([("a", True)] * 3, [("b", False)] * 4).startswith("실증기간에서만")


def test_the_report_runs_without_records_and_says_there_are_no_live_trades():
    universe = [{"ticker": "AAA", "kind": "종목", "setup": "눌림 매수", "return20d": 0.1,
                 "plan": {"stopPct": -0.05, "entry": 100.0, "stop": 95.0, "targets": [{"price": 105.0, "atr": 2}, {"price": 110.0, "atr": 4}]}}]
    bars = {bt.BENCHMARK: {day: [0, 100, 101, 99, 100] for day in DAYS}, "AAA": {day: [0, 100, 101, 99, 100] for day in DAYS}}
    text = discovery.report([plan(DAYS[0], universe, [ITEM])], bars, DAYS, [], "2026-12-07")
    assert text.startswith(discovery.HEADING)
    assert "(실증기간 거래 없음)" in text and "### 4. 매매법" in text

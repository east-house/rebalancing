from market_report_pipeline import swing_account as swing
from market_report_pipeline import swing_backtest as bt
from market_report_pipeline import swing_exits as exits_review
from market_report_pipeline import swing_replay as replay

DAY = "2026-12-07"
ITEM = {"ticker": "AAA", "name": "Alpha", "kind": "종목", "setup": "눌림", "reference": 100.0, "stop": 95.0,
        "stopBasis": "20일선", "atr": 2.5, "target1": 105.0, "target2": 110.0, "mddTarget": 108.0}


def bought(exits=swing.EXITS):
    account, skipped = swing.buy(swing.new_account(DAY), ITEM, DAY, 0, 100.0, False, exits=exits)
    assert skipped is None
    return account


def test_the_default_exits_are_the_account_rules():
    assert swing.EXITS == swing.Exits(0.5, 1.0, swing.FINAL_NEAREST, swing.TRAIL_ATR, swing.FIRST_TARGET_SESSIONS)
    account = swing.apply_bar(bought(), "AAA", [10, 104, 108.5, 103, 108], DAY)
    assert [(t["shares"], t["reason"]) for t in account["trades"] if t["side"] == "SELL"] == [(9, "1차 익절(일부)"), (10, "MDD 익절")]


def test_other_exits_sell_at_other_points():
    everything = swing.Exits(first_share=1.0)
    account = swing.apply_bar(bought(everything), "AAA", [10, 104, 106, 103, 105], DAY, everything)
    assert [(t["shares"], t["price"], t["reason"]) for t in account["trades"] if t["side"] == "SELL"] == [(19, 105, "1차 익절")]

    second = swing.Exits(final=swing.FINAL_SECOND)
    account = swing.apply_bar(bought(second), "AAA", [10, 104, 108.5, 103, 108], DAY, second)
    assert [t["reason"] for t in account["trades"] if t["side"] == "SELL"] == ["1차 익절(일부)"]

    trail_only = swing.Exits(final=swing.FINAL_NONE)
    account = swing.apply_bar(bought(trail_only), "AAA", [10, 104, 115, 103, 114], DAY, trail_only)
    assert len(account["positions"]) == 1 and account["positions"][0]["firstHit"]

    earlier = swing.Exits(target1_scale=0.6)
    assert bought(earlier)["positions"][0]["target1"] == 103.0


def test_settle_uses_the_trailing_distance_and_the_first_point_limit_it_is_given():
    position = {**bought()["positions"][0], "firstHit": True, "highestClose": 110, "sessionsHeld": 3}
    account = {**bought(), "positions": [position]}
    assert swing.settle(account, DAY, {"AAA": (0, 104.0)})["positions"]  # 110 − 3 × 2.5 = 102.5
    sold = swing.settle(account, DAY, {"AAA": (0, 104.0)}, swing.Exits(trail_atr=2.0))
    assert sold["trades"][-1]["reason"] == "추적 손절(최고 종가 −2 ATR)"
    waiting = {**position, "firstHit": False, "sessionsHeld": 4}
    sold = swing.settle({**account, "positions": [waiting]}, DAY, {"AAA": (0, 100.0)}, swing.Exits(first_target_sessions=5))
    assert sold["trades"][-1]["reason"] == "5거래일 1차 미도달"


def test_an_exit_rule_counts_the_sells_that_differ():
    current, other = bought(), swing.apply_bar(bought(), "AAA", [10, 104, 106, 103, 105], DAY)
    assert replay.changed_trades(bt.CURRENT_RULES, other, current) == 0
    assert replay.changed_trades(bt.Variant("x", exits=swing.Exits(first_share=1.0)), other, current) == 1


def test_endings_and_verdicts():
    def trip(reasons, finished=True):
        return bt.RoundTrip("v", "AAA", DAY, DAY if finished else None, "—", "—", "—", 0.0, finished, reasons)

    assert exits_review.ending(trip("손절(20일선)")) == "손절"
    assert exits_review.ending(trip("1차 익절(일부) / 추적 손절(최고 종가 −3 ATR)")) == "1차 익절 뒤 추적 매도"
    assert exits_review.ending(trip("1차 익절(일부) / MDD 익절")) == "2차·MDD 익절"
    assert exits_review.ending(trip("1차 익절")) == "1차 익절에서 전량"
    assert exits_review.ending(trip("10거래일 1차 미도달")) == "1차 미도달 매도"
    assert exits_review.ending(trip("", finished=False)) == "보유 중"
    assert exits_review.choice_verdict(0.0, 0.01, 12) == "가설로 올릴 만함"
    assert exits_review.choice_verdict(0.0, 0.01, 3).startswith("관찰")
    assert exits_review.choice_verdict(-0.02, 0.01, 12) == "지금보다 낫지 않음"
    assert exits_review.choice_verdict(-0.02, 0.0, 0) == "아직 시험 안 됨 (실증기간 다른 거래 0건)"
    assert exits_review.EXIT_CHOICES[0][1] == swing.EXITS
    assert exits_review.variant_for(*exits_review.EXIT_CHOICES[0]) is bt.CURRENT_RULES

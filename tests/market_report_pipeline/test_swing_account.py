from datetime import datetime, timedelta, timezone

from market_report_pipeline import swing_account as swing

DAY = "2026-12-07"  # a Monday XNYS session; the open is 14:30 UTC (EST)
OPEN = datetime(2026, 12, 7, 14, 30, tzinfo=timezone.utc)
ITEM = {"ticker": "AAA", "name": "Alpha", "kind": "종목", "setup": "돌파", "reference": 100.0, "stop": 95.0,
        "stopBasis": "돌파 전 고점", "atr": 2.5, "target1": 105.0, "target2": 110.0, "mddTarget": 108.0}
PLAN = {"displayDate": DAY, "marketDate": "2026-12-04", "tradeDate": DAY, "candidates": [ITEM]}


def at(minutes: float) -> datetime:
    return OPEN + timedelta(minutes=minutes)


def bars_from(rows):
    """rows: (minutes after open, open, high, low, close) for AAA."""
    series = [[int(at(m).timestamp()), o, h, l, c] for m, o, h, l, c in rows]
    return lambda ticker, start, end: [bar for bar in series if start.timestamp() <= bar[0] <= end.timestamp()]


def step(account, records, now, bars, plan=PLAN):
    account, changed = swing.run(account, records, now, lambda day: plan, bars)
    return account, {**records, **changed}


def test_buys_at_the_first_bar_open_and_stops_out_on_a_later_bar():
    bars = bars_from([(0, 100, 101, 99, 100.5), (5, 100.5, 101, 99.5, 100), (65, 99, 99, 94, 94.5)])
    account, records = step(None, {}, at(6), bars)
    assert [t["side"] for t in account["trades"]] == ["BUY"]
    buy = account["trades"][0]
    assert buy["price"] == 100 and buy["shares"] == 19  # floor(2000 / (100 × 1.001))
    assert records[DAY]["stages"]["open"] and not records[DAY]["closed"]

    account, records = step(account, records, at(75), bars)
    sell = account["trades"][-1]
    assert sell["side"] == "SELL" and sell["price"] == 95 and sell["reason"] == "손절(돌파 전 고점)"
    assert account["positions"] == []


def test_sells_half_at_the_first_point_and_the_rest_at_the_nearer_of_mdd_and_second():
    bars = bars_from([(0, 100, 101, 99, 100), (60, 104, 105.5, 103, 105), (120, 106, 108.2, 105, 108)])
    account, records = step(None, {}, at(1), bars)
    account, records = step(account, records, at(130), bars)
    sells = [t for t in account["trades"] if t["side"] == "SELL"]
    assert [(t["shares"], t["price"], t["reason"]) for t in sells] == [(9, 105, "1차 익절(일부)"), (10, 108, "MDD 익절")]
    assert account["positions"] == []
    assert sells[0]["realizedPnl"] > 0


def test_a_late_first_run_buys_at_the_latest_bar_and_says_so():
    bars = bars_from([(0, 100, 101, 99, 100), (40, 101, 102, 100, 101.5)])
    account, _ = step(None, {}, at(42), bars)
    assert account["trades"][0]["price"] == 101 and account["trades"][0]["reason"] == "장 시작 매수 (지연)"


def test_skips_a_candidate_that_opens_under_its_stop():
    bars = bars_from([(0, 94, 96, 93, 95)])
    account, records = step(None, {}, at(6), bars)
    assert account["trades"] == []
    assert records[DAY]["candidates"][0]["skipped"] == "매수가가 손절선 아래"


def test_close_saves_the_bars_and_the_day_once():
    bars = bars_from([(0, 100, 101, 99, 100), (385, 101, 102, 100.5, 101.5)])
    account, records = step(None, {}, at(1), bars)
    account, records = step(account, records, at(400), bars)
    record = records[DAY]
    assert record["closed"] and record["bars"]["AAA"][-1][4] == 101.5
    assert account["days"][-1]["date"] == DAY and account["positions"][0]["sessionsHeld"] == 1
    again, changed = swing.run(account, records, at(420), lambda day: PLAN, bars)
    assert changed == {} and again == account


def test_no_report_for_the_session_buys_nothing():
    account, records = step(None, {}, at(6), bars_from([(0, 100, 101, 99, 100)]), plan=None)
    assert account["trades"] == [] and "후보가 없습니다" in records[DAY]["note"]


def test_holding_limits_and_trailing_exit():
    position = {"ticker": "AAA", "shares": 10, "cost": 1000.0, "entryPrice": 100, "firstHit": False, "sessionsHeld": 9,
                "highestClose": 101, "atr": 2.0}
    account = {**swing.new_account(DAY), "positions": [position]}
    settled = swing.settle(account, DAY, {"AAA": (0, 100.0)})
    assert settled["trades"][-1]["reason"] == "10거래일 1차 미도달"

    trailing = {**position, "firstHit": True, "sessionsHeld": 3, "highestClose": 120}
    settled = swing.settle({**account, "positions": [trailing]}, DAY, {"AAA": (0, 113.0)})
    assert settled["trades"][-1]["reason"] == "추적 손절(최고 종가 −3 ATR)"


def test_a_missed_close_is_settled_by_the_next_run():
    bars = bars_from([(0, 100, 101, 99, 100), (385, 101, 102, 100.5, 101.5)])
    account, records = step(None, {}, at(1), bars)
    next_morning = datetime(2026, 12, 8, 14, 0, tzinfo=timezone.utc)  # before Tuesday's open
    account, changed = swing.run(account, records, next_morning, lambda day: None, bars)
    assert changed[DAY]["closed"] and account["days"][-1]["date"] == DAY


def test_weekends_do_nothing():
    saturday = datetime(2026, 12, 5, 15, 0, tzinfo=timezone.utc)
    assert swing.run(None, {}, saturday, lambda day: PLAN, bars_from([])) == (None, {})

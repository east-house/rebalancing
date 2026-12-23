from datetime import datetime, timedelta, timezone

import pytest

from market_report_pipeline import meritz_quotes, swing_account as swing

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
    return lambda ticker, start, end, need=None: [bar for bar in series if start.timestamp() <= bar[0] <= end.timestamp()]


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
    bars = bars_from([(0, 100, 101, 99, 100), (40, 99.5, 100, 99, 99.8)])
    account, _ = step(None, {}, at(42), bars)
    assert account["trades"][0]["price"] == 99.5 and account["trades"][0]["reason"] == "장 시작 매수 (지연)"


def test_the_account_has_no_reward_to_risk_check_but_buy_can_apply_one():
    # 101: 4 to the first point (105) and 6 to the stop (95), under 1:1.
    account, _ = step(None, {}, at(6), bars_from([(0, 101, 102, 100, 101.5)]))
    assert account["trades"][0]["price"] == 101
    _, skipped = swing.buy(swing.new_account(DAY), ITEM, DAY, OPEN.timestamp(), 101, False, min_reward_risk=1.0)
    assert skipped == "손익비 1:1 미만(1차 익절가가 손절폭보다 가까움)"


def test_no_breakout_buy_while_the_report_says_downtrend():
    bars = bars_from([(0, 100, 101, 99, 100.5)])
    down = {**PLAN, "research": {"market": {"state": "하락 추세"}}}
    account, records = step(None, {}, at(6), bars, plan=down)
    assert account["trades"] == [] and records[DAY]["candidates"][0]["skipped"] == "하락 추세 돌파 제외"
    trend = {**down, "candidates": [{**ITEM, "setup": "추세 추종"}]}
    assert len(step(None, {}, at(6), bars, plan=trend)[0]["trades"]) == 1
    for state in ("조정", None):
        plan = {**PLAN, "research": {"market": {"state": state}}}
        assert len(step(None, {}, at(6), bars, plan=plan)[0]["trades"]) == 1
    assert len(step(None, {}, at(6), bars)[0]["trades"]) == 1  # a plan without the snapshot buys as before


def test_buys_only_the_trading_pages_size_share_of_a_slot():
    bars = bars_from([(0, 100, 101, 99, 100.5)])
    account, records = step(None, {}, at(6), bars, plan={**PLAN, "sizeMultiplier": 0.25})
    buy = account["trades"][0]
    assert buy["shares"] == 4 and buy["reason"] == "장 시작 매수 (비중 ×0.25)"  # floor(500 / (100 × 1.001))
    assert records[DAY]["sizeMultiplier"] == 0.25


def test_a_share_dearer_than_the_reduced_amount_is_skipped_and_an_unknown_guide_keeps_full_size():
    bars = bars_from([(0, 600, 601, 599, 600)])
    pricey = {**ITEM, "stop": 550.0, "target1": 650.0, "target2": 700.0, "mddTarget": None}
    account, records = step(None, {}, at(6), bars, plan={**PLAN, "sizeMultiplier": 0.25, "candidates": [pricey]})
    assert account["trades"] == []
    assert records[DAY]["candidates"][0]["skipped"] == "배정 금액(비중 ×0.25)으로 1주 미만"
    account, _ = step(None, {}, at(6), bars, plan={**PLAN, "sizeMultiplier": None, "candidates": [pricey]})
    assert account["trades"][0]["shares"] == 3 and account["trades"][0]["reason"] == "장 시작 매수"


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


def test_premarket_bars_are_charted_but_never_traded():
    # A pre-market dip under the stop (08:00) must not sell; the chart still keeps that bar.
    bars = bars_from([(-90, 96, 96, 90, 91), (0, 100, 101, 99, 100), (385, 101, 102, 100.5, 101.5)])
    account, records = step(None, {}, at(1), bars)
    account, records = step(account, records, at(400), bars)
    assert [t["side"] for t in account["trades"]] == ["BUY"]
    assert records[DAY]["bars"]["AAA"][0][0] == int(at(-90).timestamp())


def test_bar_source_uses_meritz_and_falls_back_to_yahoo():
    meritz_bars = [[int(at(0).timestamp()), 1, 2, 0.5, 1.5]]
    source = swing.BarSource(meritz=lambda t, s, e: (meritz_bars, True), yahoo=lambda t, s, e: [["yahoo"]])
    assert source("AAA", at(0), at(60), at(0)) == meritz_bars and source.used == {"AAA": "메리츠"}

    short = swing.BarSource(meritz=lambda t, s, e: ([[int(at(300).timestamp()), 1, 1, 1, 1]], False), yahoo=lambda t, s, e: [["yahoo"]])
    assert short("AAA", at(0), at(390), at(0)) == [["yahoo"]] and short.used == {"AAA": "Yahoo"}

    def down(*args):
        raise meritz_quotes.MeritzUnavailable("no credentials")
    failing = swing.BarSource(meritz=down, yahoo=lambda t, s, e: [["yahoo"]])
    assert failing("AAA", at(0), at(60), at(0)) == [["yahoo"]]


def test_meritz_client_refuses_anything_but_quote_paths(monkeypatch):
    calls = []
    monkeypatch.setattr(meritz_quotes.requests, "get", lambda *a, **k: calls.append(a))
    for path in ["/trading/v1/overseas/orders/buy", "/accounts/v1/me/holdings", "/market/../trading/v1/orders"]:
        with pytest.raises(PermissionError):
            meritz_quotes.market_get(path, {})
    assert calls == []


def test_meritz_rows_become_bars_keyed_by_their_start():
    # 23:35 KST end = 09:35 New York (EST) end = the 09:30 bar.
    row = {"korea_date": "20261207", "korea_hour": "233500", "oprc": "100.5", "hprc": "101", "lprc": "99.5", "prpr": "100.25", "cntg_vol": 1520}
    assert meritz_quotes._bar(row) == [int(OPEN.timestamp()), 100.5, 101.0, 99.5, 100.25, 1520]
    assert meritz_quotes._bar({k: v for k, v in row.items() if k != "cntg_vol"})[5] is None
    assert meritz_quotes._bar({**row, "prpr": ""}) is None


def test_meritz_pages_back_until_the_start(monkeypatch):
    def page(start_minute):
        rows = []
        for m in range(start_minute + 35, start_minute - 5, -5):  # newest first, 8 bars
            end = OPEN + timedelta(minutes=m + 5)
            kst = end.astimezone(meritz_quotes.KST)
            rows.append({"korea_date": kst.strftime("%Y%m%d"), "korea_hour": kst.strftime("%H%M%S"), "oprc": "1", "hprc": "1", "lprc": "1", "prpr": "1"})
        return rows
    answers = iter([{"rsp_cd": "0000", "data": page(40), "tr_cont": "1", "tr_cont_key": "k"},
                    {"rsp_cd": "0000", "data": page(0), "tr_cont": "1", "tr_cont_key": "k2"}])
    seen = []
    monkeypatch.setattr(meritz_quotes, "market_get", lambda path, params: seen.append((path, params.get("tr_cont"))) or next(answers))
    monkeypatch.setitem(meritz_quotes._exchange_of, "AAA", "NY")
    bars, reached = meritz_quotes.fetch_minute_bars("AAA", OPEN, at(80))
    assert reached and len(bars) == 16 and bars[0][0] == int(OPEN.timestamp())
    assert [p for p, _ in seen] == [meritz_quotes.MINUTES_PATH] * 2 and seen[1][1] == "1"


def test_a_whole_missed_session_still_checks_held_positions():
    # Bought Monday; no run at all on Tuesday (a stop hit at 11:00); the next run is Wednesday.
    tuesday = OPEN + timedelta(days=1)
    rows = [[int(OPEN.timestamp()), 100, 101, 99, 100], [int((OPEN + timedelta(minutes=385)).timestamp()), 100, 100.5, 99.5, 100],
            [int((tuesday + timedelta(minutes=90)).timestamp()), 97, 97, 94, 94.5]]
    bars = lambda ticker, start, end, need=None: [bar for bar in rows if start.timestamp() <= bar[0] <= end.timestamp()]
    account, records = step(None, {}, at(1), bars)
    wednesday = OPEN + timedelta(days=2, minutes=65)
    account, changed = swing.run(account, records, wednesday, lambda day: None, bars)
    assert sorted(changed) == ["2026-12-07", "2026-12-08", "2026-12-09"]
    assert account["sessions"] == ["2026-12-07", "2026-12-08", "2026-12-09"]
    sell = account["trades"][-1]
    assert sell["date"] == "2026-12-08" and sell["reason"] == "손절(돌파 전 고점)"
    assert "일괄 처리" in changed["2026-12-08"]["note"] and changed["2026-12-08"]["closed"]
    assert [day["date"] for day in account["days"]] == ["2026-12-07", "2026-12-08"]


def test_positions_carry_their_latest_price_for_valuation_between_runs():
    bars = bars_from([(0, 100, 101, 99, 100.5), (5, 100.5, 102, 100, 101.5), (10, 101.5, 102, 101, 101.8)])
    account, records = step(None, {}, at(1), bars)
    position = account["positions"][0]
    assert position["lastPrice"] == 100 and position["lastPriceAt"] == swing.iso(OPEN.timestamp())

    account, records = step(account, records, at(12), bars)
    position = account["positions"][0]
    # Last completed bar (09:35–09:40) closes at 101.5; the 09:40 bar is still forming at 09:42.
    assert position["lastPrice"] == 101.5 and position["lastPriceAt"] == swing.iso(OPEN.timestamp() + 600)
    value = account["cash"] + position["shares"] * position["lastPrice"]
    assert round(value, 2) == round(swing.INITIAL_CASH - position["cost"] + position["shares"] * 101.5, 2)


def test_a_single_share_is_sold_whole_at_the_first_point():
    bars = bars_from([(0, 100, 101, 99, 100), (60, 104, 105.5, 103, 105)])
    account, records = step(None, {}, at(1), bars)
    account["positions"][0]["shares"] = 1
    account, records = step(account, records, at(70), bars)
    sells = [t for t in account["trades"] if t["side"] == "SELL"]
    assert [(t["shares"], t["reason"]) for t in sells] == [(1, "1차 익절(일부)")]


def _lots(pnls):
    """Trades for positions closed in order with these profits (one buy and one sell each)."""

    trades = []
    for index, pnl in enumerate(pnls):
        ticker = f"T{index}"
        trades += [{"ticker": ticker, "date": "2026-11-02", "side": "BUY", "shares": 2, "realizedPnl": 0.0},
                   {"ticker": ticker, "date": "2026-11-03", "side": "SELL", "shares": 1, "realizedPnl": pnl / 2},
                   {"ticker": ticker, "date": "2026-11-03", "side": "SELL", "shares": 1, "realizedPnl": pnl / 2}]
    return trades


def test_closed_positions_count_once_after_their_last_sell():
    trades = _lots([10, -5]) + [{"ticker": "OPEN", "side": "BUY", "shares": 3, "realizedPnl": 0.0}]
    assert swing.closed_lot_pnls(trades) == [10, -5]
    assert swing.profit_factor([10, -5]) == 2 and swing.profit_factor([-1]) == 0


def test_size_boost_needs_20_closed_positions_and_a_profit_factor_of_1_2():
    assert swing.size_boost({"trades": _lots([12, -10] * 9)}) == 1.0  # 18 closed
    assert swing.size_boost({"trades": _lots([12, -10] * 10)}) == swing.BOOST_FACTOR  # 20 closed, PF 1.2
    assert swing.size_boost({"trades": _lots([11, -10] * 10)}) == 1.0  # PF 1.1


def test_size_boost_stays_on_until_the_profit_factor_falls_below_1():
    on = [12, -10] * 10
    assert swing.size_boost({"trades": _lots(on + [10, -10])}) == swing.BOOST_FACTOR  # PF 1.0: still on
    assert swing.size_boost({"trades": _lots(on + [-10, -10, -10])}) == 1.0  # PF below 1: off
    assert swing.size_boost({"trades": _lots(on + [-10, -10, -10] + [30, 30])}) == swing.BOOST_FACTOR  # back on


def test_a_boosted_account_buys_one_and_a_half_times_the_usual_amount():
    boosted = {**swing.new_account(DAY), "trades": _lots([12, -10] * 10)}
    account, _ = step(boosted, {}, at(6), bars_from([(0, 100, 101, 99, 100.5)]))
    buy = account["trades"][-1]
    assert buy["shares"] == 29 and buy["reason"] == "장 시작 매수 (비중 ×1.5)"  # floor(3000 / (100 × 1.001))


def test_the_four_phase_size_can_exceed_one_slot_up_to_1_33():
    bars = bars_from([(0, 100, 101, 99, 100.5)])
    account, records = step(None, {}, at(6), bars, plan={**PLAN, "sizeMultiplier": 1.33, "phase": "하락·공포"})
    assert account["trades"][0]["shares"] == 26  # floor(2660 / (100 × 1.001))
    assert records[DAY]["phase"] == "하락·공포" and records[DAY]["sizeMultiplier"] == 1.33
    account, _ = step(None, {}, at(6), bars, plan={**PLAN, "sizeMultiplier": 2.0})
    assert account["trades"][0]["shares"] == 19  # a size above the four-phase maximum is ignored (×1)


def test_a_trend_up_session_keeps_the_rest_for_the_trailing_exit_only():
    bars = bars_from([(0, 100, 101, 99, 100), (60, 104, 105.5, 103, 105), (120, 106, 108.2, 105, 108)])
    plan = {**PLAN, "phase": "추세 상승"}
    account, records = step(None, {}, at(1), bars, plan)
    account, records = step(account, records, at(130), bars, plan)
    sells = [t for t in account["trades"] if t["side"] == "SELL"]
    assert [(t["shares"], t["price"], t["reason"]) for t in sells] == [(9, 105, "1차 익절(일부)")]
    assert account["positions"][0]["shares"] == 10  # no MDD or second take-profit in 추세 상승


def test_phase_exits_fall_back_to_the_usual_rules():
    assert swing.phase_exits("추세 상승") == swing.Exits(final=swing.FINAL_NONE, trail_atr=4.0)
    assert swing.phase_exits("보합") == swing.EXITS and swing.phase_exits(None) == swing.EXITS

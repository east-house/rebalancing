from market_report_pipeline import swing_backtest as bt

DAYS = ["2026-10-01", "2026-10-02", "2026-10-05"]
TS = {day: 1_790_000_000 + index * 86_400 for index, day in enumerate(DAYS)}


def item(ticker, stop=95.0, target1=105.0):
    return {"ticker": ticker, "name": ticker, "kind": "종목", "setup": "돌파", "reference": 100.0, "stop": stop,
            "stopBasis": "돌파 전 고점", "atr": 2.5, "target1": target1, "target2": 110.0, "mddTarget": None}


def plan(day, items, *, size=1.0, state="상승 집중", gate=None, groups=None):
    universe = [{"ticker": i["ticker"], "group": (groups or {}).get(i["ticker"], i["ticker"])} for i in items]
    return {"displayDate": day, "marketDate": day, "tradeDate": day, "sizeMultiplier": size, "candidates": items,
            "research": {"market": {"state": state, "eventGate": gate}, "universe": universe}}


def bars(rows):
    """rows: {ticker: [(day, open, high, low, close)]}"""
    return {ticker: {day: [TS[day], o, h, l, c] for day, o, h, l, c in series} for ticker, series in rows.items()}


def run(variant, plans, data):
    account, curve, entries = bt.simulate(variant, plans, data, DAYS)
    return account, curve, bt.round_trips(variant, account, entries)


def test_buys_at_the_open_and_stops_out_the_same_day_with_the_stop_checked_first():
    data = bars({"AAA": [("2026-10-01", 100, 106, 94, 104), ("2026-10-02", 104, 105, 103, 104), ("2026-10-05", 104, 105, 103, 104)]})
    account, curve, trips = run(bt.Variant("t"), [plan("2026-10-01", [item("AAA")])], data)
    assert [(t["side"], t["price"]) for t in account["trades"]] == [("BUY", 100), ("SELL", 95)]
    assert trips[0].finished and trips[0].ret < -0.04 and trips[0].reward_risk == 1.0
    assert curve[-1][1] == account["cash"]


def test_size_guide_and_the_one_to_one_check_follow_the_variant():
    data = bars({"AAA": [(d, 101, 102, 100, 101.5) for d in DAYS]})
    plans = [plan("2026-10-01", [item("AAA")], size=0.25)]
    account, _, _ = run(bt.Variant("t", min_reward_risk=1.0), plans, data)
    assert account["trades"] == []  # 4 to the first point, 6 to the stop
    account, _, trips = run(bt.Variant("t"), plans, data)
    assert account["trades"][0]["shares"] == 4 and not trips[0].finished and trips[0].size_guide == 0.25
    account, _, _ = run(bt.Variant("t", sized=False), plans, data)
    assert account["trades"][0]["shares"] == 19


def test_defensive_event_and_group_filters_skip_buys():
    flat = [(d, 100, 101, 99, 100) for d in DAYS]
    data = bars({"AAA": flat, "BBB": flat})
    same = {"AAA": "필수소비재", "BBB": "필수소비재"}
    plans = [plan("2026-10-01", [item("AAA"), item("BBB")], groups=same)]
    assert len(run(bt.Variant("t"), plans, data)[0]["positions"]) == 2
    assert [p["ticker"] for p in run(bt.Variant("t", one_per_group=True), plans, data)[0]["positions"]] == ["AAA"]
    assert run(bt.Variant("t", skip_defensive=True), [plan("2026-10-01", [item("AAA")], size=0.25)], data)[0]["trades"] == []
    assert run(bt.Variant("t", skip_event_days=True), [plan("2026-10-01", [item("AAA")], gate="CPI")], data)[0]["trades"] == []


def test_max_drawdown_and_summary():
    assert bt.max_drawdown([100, 110, 99, 120]) == 99 / 110 - 1
    trips = [bt.RoundTrip("t", "A", "d", "d", "s", "돌파", "g", r, True, "") for r in (0.1, -0.05, 0.02)]
    summary = bt.summarize(trips)
    assert summary["count"] == 3 and round(summary["pf"], 6) == round(0.12 / 0.05, 6) and summary["win"] == 2 / 3

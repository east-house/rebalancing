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


def test_position_cap_defensive_factor_and_time_stop_variants():
    flat = [(d, 100, 101, 99, 100) for d in DAYS]
    data = bars({"AAA": flat, "BBB": flat})
    plans = [plan("2026-10-01", [item("AAA"), item("BBB")])]
    assert [p["ticker"] for p in run(bt.Variant("t", max_positions=1), plans, data)[0]["positions"]] == ["AAA"]
    guide = [plan("2026-10-01", [item("AAA")], size=0.25)]
    assert run(bt.Variant("t"), guide, data)[0]["trades"][0]["shares"] == 4
    assert run(bt.Variant("t", defensive_factor=0.5), guide, data)[0]["trades"][0]["shares"] == 2
    # H-22: the report's guide is ignored except on 하락 추세 days, which buy the given multiplier.
    assert run(bt.Variant("t", downtrend_size=0.5), guide, data)[0]["trades"][0]["shares"] == 19
    down = [plan("2026-10-01", [{**item("AAA"), "setup": "추세 추종"}], size=0.25, state="하락 추세")]
    assert run(bt.Variant("t", downtrend_size=0.5), down, data)[0]["trades"][0]["shares"] == 9
    slide = bars({"AAA": [("2026-10-01", 100, 101, 98, 99), ("2026-10-02", 99, 100, 97, 98), ("2026-10-05", 98, 99, 97, 98)]})
    plans = [plan("2026-10-01", [item("AAA", stop=90.0)])]
    assert run(bt.Variant("t"), plans, slide)[0]["trades"][-1]["side"] == "BUY"
    account = run(bt.Variant("t", time_stop_sessions=2), plans, slide)[0]
    assert account["trades"][-1]["reason"] == "2거래일 손실 정체" and account["positions"] == []


def test_max_drawdown_and_summary():
    assert bt.max_drawdown([100, 110, 99, 120]) == 99 / 110 - 1
    trips = [bt.RoundTrip("t", "A", "d", "d", "s", "돌파", "g", r, True, "") for r in (0.1, -0.05, 0.02)]
    summary = bt.summarize(trips)
    assert summary["count"] == 3 and round(summary["pf"], 6) == round(0.12 / 0.05, 6) and summary["win"] == 2 / 3


# --------------------------------------------------------------------------------------------
# Daily bars: Meritz first, Yahoo when Meritz fails, the last cached copy when both fail

from datetime import date, datetime, timezone  # noqa: E402

import pytest  # noqa: E402

from market_report_pipeline import meritz_quotes  # noqa: E402


def test_meritz_daily_rows_are_keyed_by_session_date_with_the_new_york_open_stamp(monkeypatch):
    pages = [
        {"rsp_cd": "0000", "tr_cont": "1", "tr_cont_key": "k1",
         "data": [{"date": "20261210", "oprc": "717.96", "hprc": "725.58", "lprc": "702.75", "prpr": "703.5"},
                  {"date": "20261009", "oprc": "1", "hprc": "1", "lprc": "1", "prpr": "1"}]},
        {"rsp_cd": "0000", "data": [{"date": "20260924", "oprc": "764.07", "hprc": "768.95", "lprc": "763.25", "prpr": "767.18"},
                                    {"date": "bad"}]},
    ]
    calls = []

    def fake_get(path, params):
        calls.append((path, params))
        return pages[len(calls) - 1]

    monkeypatch.setattr(meritz_quotes, "_exchange_of", {})
    monkeypatch.setattr(meritz_quotes, "market_get", fake_get)
    bars = meritz_quotes.fetch_daily_bars("spy", date(2026, 9, 24), date(2026, 12, 10))

    assert all(path == meritz_quotes.DAYS_PATH and path.startswith("/market/") for path, _ in calls)
    assert calls[1][1]["tr_cont_key"] == "k1"
    assert list(bars) == ["2026-09-24", "2026-10-09", "2026-12-10"]
    # The same instants Yahoo's daily bars carry: 09:30 New York (EDT in September, EST in December).
    assert bars["2026-09-24"] == [1790256600, 764.07, 768.95, 763.25, 767.18]
    assert bars["2026-12-10"] == [1796913000, 717.96, 725.58, 702.75, 703.5]


def test_meritz_without_rows_on_any_exchange_is_unavailable(monkeypatch):
    monkeypatch.setattr(meritz_quotes, "_exchange_of", {})
    monkeypatch.setattr(meritz_quotes, "market_get", lambda path, params: {"rsp_cd": "0000", "data": []})
    with pytest.raises(meritz_quotes.MeritzUnavailable):
        meritz_quotes.fetch_daily_bars("ZZZ", date(2026, 10, 1), date(2026, 10, 2))


NOW = datetime(2026, 12, 10, 23, 30, tzinfo=timezone.utc)  # 18:30 New York
MERITZ_BARS = {"2026-09-30": [1, 1, 1, 1, 1], "2026-10-01": [2, 2, 2, 2, 2]}
YAHOO_BARS = {"2026-10-01": [3, 3, 3, 3, 3]}


def _no_meritz(*args):
    raise meritz_quotes.MeritzUnavailable("no credentials")


def _no_yahoo(*args, **kwargs):
    raise RuntimeError("Yahoo 1d 수집 실패: 429")


def test_load_bars_prefers_meritz_and_records_the_source(tmp_path, monkeypatch):
    monkeypatch.setattr(meritz_quotes, "fetch_daily_bars", lambda *a: MERITZ_BARS)
    monkeypatch.setattr(bt, "fetch_daily", _no_yahoo)
    bars, sources = bt.load_bars(tmp_path, {"AAA"}, "2026-10-01", NOW)
    assert bars["AAA"] == MERITZ_BARS and sources == {"AAA": "Meritz"}


def test_load_bars_uses_yahoo_when_meritz_fails_or_does_not_reach_back(tmp_path, monkeypatch):
    monkeypatch.setattr(meritz_quotes, "fetch_daily_bars", _no_meritz)
    monkeypatch.setattr(bt, "fetch_daily", lambda *a, **k: YAHOO_BARS)
    bars, sources = bt.load_bars(tmp_path / "a", {"AAA"}, "2026-10-01", NOW)
    assert bars["AAA"] == YAHOO_BARS and sources == {"AAA": "Yahoo"}

    monkeypatch.setattr(meritz_quotes, "fetch_daily_bars", lambda *a: {"2026-12-10": [4, 4, 4, 4, 4]})
    _, sources = bt.load_bars(tmp_path / "b", {"AAA"}, "2026-10-01", NOW)
    assert sources == {"AAA": "Yahoo"}


def test_load_bars_falls_back_to_the_earlier_cache_only_when_both_fail(tmp_path, monkeypatch):
    monkeypatch.setattr(meritz_quotes, "fetch_daily_bars", _no_meritz)
    monkeypatch.setattr(bt, "fetch_daily", _no_yahoo)
    with pytest.raises(RuntimeError):
        bt.load_bars(tmp_path, {"AAA"}, "2026-10-01", NOW)

    (tmp_path / "AAA.json").write_text('{"fetched": "2026-12-09", "bars": {"2026-10-01": [5, 5, 5, 5, 5]}}', encoding="utf-8")
    bars, sources = bt.load_bars(tmp_path, {"AAA"}, "2026-10-01", NOW)
    assert bars["AAA"] == {"2026-10-01": [5, 5, 5, 5, 5]} and sources == {"AAA": "이전 캐시(2026-12-09)"}
    assert bt.source_counts({"AAA": "Meritz", "BBB": "Meritz", "SPY": "Yahoo"}) == "Meritz 2, Yahoo 1"


# --------------------------------------------------------------------------------------------
# The newest session's daily bar comes from the account's own 5-minute record


OPEN, CLOSE = "2026-12-15T14:30:00Z", "2026-12-15T21:00:00Z"
OPEN_TS, CLOSE_TS = 1797345000, 1797368400


def _record(day, rows):
    return {"date": day, "session": {"open": OPEN, "close": CLOSE}, "bars": rows}


def test_session_bar_needs_the_whole_regular_session():
    full = [[OPEN_TS - 300, 1, 9, 0.5, 1], [OPEN_TS, 10, 12, 9, 11], [CLOSE_TS - 300, 11, 11.5, 8, 8.5], [CLOSE_TS, 7, 7, 7, 7]]
    assert bt.session_bar(_record("2026-12-15", {"AAA": full}), "AAA") == [OPEN_TS, 10, 12, 8, 8.5]
    assert bt.session_bar(_record("2026-12-15", {"AAA": full[:2]}), "AAA") is None
    assert bt.session_bar(_record("2026-12-15", {}), "AAA") is None


def test_only_the_newest_recorded_session_replaces_the_daily_bars():
    whole = [[OPEN_TS, 10, 12, 9, 11], [CLOSE_TS - 300, 11, 11.5, 8, 8.5]]
    daily = {"AAA": {"2026-12-14": [1, 5, 5, 5, 5], "2026-12-15": [OPEN_TS, 9, 13, 9, 12]}, "BBB": {"2026-12-15": [OPEN_TS, 1, 1, 1, 1]}}
    records = [_record("2026-12-14", {"AAA": whole}), _record("2026-12-15", {"AAA": whole})]
    fixed, note = bt.with_latest_session(daily, records)
    assert fixed["AAA"] == {"2026-12-14": [1, 5, 5, 5, 5], "2026-12-15": [OPEN_TS, 10, 12, 8, 8.5]}
    assert fixed["BBB"] == daily["BBB"] and daily["AAA"]["2026-12-15"] == [OPEN_TS, 9, 13, 9, 12]
    assert note.startswith("2026-12-15 일봉") and "1종목" in note
    assert bt.with_latest_session(daily, []) == (daily, None)


def test_account_history_variant_buys_full_slots_before_the_size_guide_started():
    data = bars({"AAA": [(d, 101, 102, 100, 101.5) for d in DAYS], "BBB": [(d, 101, 102, 100, 101.5) for d in DAYS]})
    plans = [plan("2026-10-01", [item("AAA")], size=0.25), plan("2026-10-02", [item("BBB")], size=0.25)]
    history = bt.Variant("t", phases=(("", bt.FULL_SLOTS), ("2026-10-02", bt.SIZED)))
    account = run(history, plans, data)[0]
    assert [(t["ticker"], t["shares"]) for t in account["trades"]] == [("AAA", 19), ("BBB", 4)]
    assert bt.rules_on(history, "2026-10-01") is bt.FULL_SLOTS and bt.rules_on(history, "2026-10-05") is bt.SIZED


def test_report_rows_stay_bounded_and_the_history_row_ends_with_the_current_rules():
    fixed = (bt.FULL_SLOTS, bt.SIZED, bt.PREVIOUS_RULES, bt.CURRENT_RULES)
    hypotheses = [v for v in bt.VARIANTS if v not in fixed and not v.phases]
    assert len(hypotheses) <= bt.MAX_HYPOTHESES
    history = next(v for v in bt.VARIANTS if v.phases)
    assert history.phases[0][0] == "" and history.phases[-1][1] is bt.CURRENT_RULES


def test_a_finished_candidate_keeps_its_cached_bars(tmp_path, monkeypatch):
    plans = [plan(f"2026-10-{day:02d}", [item("OLD")] if day == 1 else []) for day in range(1, 28)]
    assert bt.finished_after(plans) == {"OLD": plans[bt.ACTIVE_PLANS]["tradeDate"]}
    (tmp_path / "OLD.json").write_text('{"fetched": "2026-10-27", "source": "Yahoo", "bars": {"2026-10-01": [1, 1, 1, 1, 1]}}',
                                       encoding="utf-8")
    monkeypatch.setattr(bt, "fetch_daily_any", lambda *args: (_ for _ in ()).throw(AssertionError("refetched")))
    bars, sources = bt.load_bars(tmp_path, {"OLD"}, "2026-10-01", NOW, {"OLD": "2026-10-26"})
    assert bars["OLD"] == {"2026-10-01": [1, 1, 1, 1, 1]} and sources["OLD"] == "Yahoo"


# --------------------------------------------------------------------------------------------
# Hypotheses H-08, H-17..H-19 and the goal / split-period sections


def test_current_rules_skip_breakouts_in_downtrend_and_the_history_row_starts_it_on_its_day():
    flat = [(d, 100, 101, 99, 100) for d in DAYS]
    data = bars({"AAA": flat, "BBB": flat})
    plans = [plan("2026-10-01", [item("AAA")], state="하락 추세"), plan("2026-10-02", [item("BBB")], state="하락 추세")]
    assert run(bt.Variant(bt.CURRENT), plans, data)[0]["trades"] == []
    assert len(run(bt.Variant("t", skip_setup=""), plans, data)[0]["trades"]) == 2
    history = run(bt.Variant("t", phases=(("", bt.SIZED), ("2026-10-02", bt.CURRENT_RULES))), plans, data)[0]
    assert [t["ticker"] for t in history["trades"]] == ["AAA"]


def test_setup_skip_follows_the_market_state():
    flat = [(d, 100, 101, 99, 100) for d in DAYS]
    data = bars({"AAA": flat})
    down, up = [plan("2026-10-01", [item("AAA")], state="하락 추세")], [plan("2026-10-01", [item("AAA")])]
    only_down = bt.Variant("t", skip_setup="돌파", skip_setup_states=("하락 추세",))
    assert run(only_down, down, data)[0]["trades"] == []
    assert len(run(only_down, up, data)[0]["trades"]) == 1
    assert run(bt.Variant("t", skip_setup="돌파", skip_setup_states=()), up, data)[0]["trades"] == []
    assert len(run(bt.Variant("t", skip_setup="추세 추종"), up, data)[0]["trades"]) == 1


def test_breakout_atr_stop_replaces_the_pre_breakout_high():
    # The 95 stop is hit on the first day; with a 3 ATR stop (100 − 7.5 = 92.5) it is not.
    data = bars({"AAA": [("2026-10-01", 100, 101, 94, 100), ("2026-10-02", 100, 101, 99, 100), ("2026-10-05", 100, 101, 99, 100)]})
    plans = [plan("2026-10-01", [item("AAA")])]
    assert run(bt.Variant("t"), plans, data)[0]["trades"][-1]["reason"] == "손절(돌파 전 고점)"
    account = run(bt.Variant("t", breakout_atr_stop=3.0), plans, data)[0]
    assert account["positions"][0]["stop"] == 92.5 and account["positions"][0]["stopBasis"] == "ATR 3배"


def test_drawdown_pause_stops_new_buys_then_restarts_from_that_day():
    v = bt.Variant("t", pause_drawdown=0.03, pause_sessions=2)
    assert bt._guard(v, 10_000, 0, 9_800) == (10_000, 0)
    assert bt._guard(v, 10_000, 0, 9_600) == (10_000, 2)
    assert bt._guard(v, 10_000, 2, 9_500) == (10_000, 1)
    assert bt._guard(v, 10_000, 1, 9_500) == (9_500, 0)
    assert bt._guard(bt.Variant("t"), 10_000, 0, 1) == (10_000, 0)
    data = bars({"AAA": [("2026-10-01", 100, 101, 50, 60), ("2026-10-02", 100, 101, 99, 100), ("2026-10-05", 100, 101, 99, 100)],
                 "BBB": [(d, 100, 101, 99, 100) for d in DAYS]})
    plans = [plan("2026-10-01", [item("AAA")]), plan("2026-10-02", [item("BBB")])]
    tickers = [t["ticker"] for t in run(bt.Variant("t", pause_drawdown=0.005), plans, data)[0]["trades"] if t["side"] == "BUY"]
    assert tickers == ["AAA"]


def test_split_verdict_and_goal_table():
    assert bt._verdict((0.05, 0.0), (0.05, -0.01)) == "두 기간 모두 같거나 나음(채택 후보)"
    assert bt._verdict((0.06, -0.02), (0.05, -0.01)) == "한 기간만 나음"
    assert bt._verdict((0.04, -0.02), (0.05, -0.01)) == "두 기간 모두 못함"
    assert bt._verdict((0.05, -0.01), (0.05, -0.01)) == "나은 기간 없음"
    assert bt._verdict((0.01,), (0.0,)) == "나음(한 기간뿐)"
    flat = [(d, 100, 101, 99, 100) for d in DAYS]
    data = bars({"AAA": flat, "SPY": flat})
    plans = [plan("2026-10-01", [item("AAA")])]
    results = [(v, *run(v, plans, data)[1:]) for v in (bt.Variant(bt.CURRENT), bt.Variant("x", sized=False))]
    goal = bt.goals(results)
    assert goal[2].startswith(f"| {bt.CURRENT} |") and goal[2].endswith("| 미달 |")
    split = bt.periods(plans + [plan("2026-10-02", [item("AAA")])], data, DAYS, "2026-10-02")
    assert split[0].startswith("- 검증기간 2026-10-01 ~ 2026-10-01 (1거래일), 실증기간 2026-10-02 ~ 2026-10-05 (2거래일)")
    rows = {line.split(" | ")[0].strip("| "): line for line in split[4:]}
    assert set(rows) == {v.name for v in bt.VARIANTS} and rows[bt.CURRENT].endswith("| — |")
    assert bt.periods(plans, data, DAYS, "2026-10-01")[0].startswith("- 검증기간 없음, 실증기간 2026-10-01")


def test_the_window_reaches_five_years_back_from_the_newest_plan_but_not_before_the_data():
    assert bt.window_start("2026-12-15") == bt.DATA_START
    assert bt.window_start("2032-03-01") == "2027-03-01"
    assert bt.years_before("2028-02-29", 5) == "2023-02-28"


def test_current_period_runs_every_rule_from_the_account_start_beside_the_account():
    flat = [(d, 100, 101, 99, 100) for d in DAYS]
    data = bars({"AAA": flat, "BBB": flat, "SPY": flat})
    plans = [plan("2026-10-01", [item("AAA")]), plan("2026-10-02", [item("BBB")])]
    records = [{"date": "2026-10-02", "account": {"summary": {"equity": 9_900.0}}},
               {"date": "2026-10-05", "account": {"summary": {"equity": 9_950.0}}}]
    lines = bt.current_period(records, plans, data, DAYS)
    assert lines[1].startswith("## 0. 실증기간 일봉 근사 (2026-10-02 계좌 시작 ~ 2026-10-05, 2거래일)")
    assert lines[7].startswith("| **실제 계좌** (2026-10-05 기록) | -0.50% |")
    rows = {line.split(" | ")[0].strip("| "): line for line in lines[8:]}
    assert set(rows) == {v.name for v in bt.VARIANTS}
    assert " | 1 | " in rows[bt.CURRENT]  # only BBB: AAA's report is before the account start
    assert bt.current_period([], plans, data, DAYS) == []

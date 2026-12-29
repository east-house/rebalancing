"""The trading report's input: state change, rotations, event risks and data caveats."""

from __future__ import annotations

from market_report_pipeline import trading_context as context


def test_state_change_compares_with_the_rules_one_and_five_sessions_earlier():
    state = {"state": "조정", "risk_level": "보통", "previous": {
        "1d": {"state": "상승 중 눌림", "risk_level": "낮음"}, "5d": {"state": "조정", "risk_level": "보통"}}}

    change = context.state_change(state)

    assert change["changed1d"] is True and change["previous1d"] == "상승 중 눌림"
    assert change["changed5d"] is False and change["previousRisk1d"] == "낮음"


def test_reports_without_previous_states_show_no_change():
    change = context.state_change({"state": "조정", "risk_level": "보통"})

    assert change["previous1d"] is None and change["changed1d"] is False


def test_rank_shifts_keep_moves_of_two_or_more_biggest_first():
    rows = [
        {"sector_display": "정보기술", "rank": 5, "rank_change_1d": 6.0, "rank_change_5d": 6.0},
        {"sector_display": "에너지", "rank": 8, "rank_change_1d": 1.0, "rank_change_5d": 2.0},
        {"sector_display": "금융", "rank": 11, "rank_change_1d": -3.0, "rank_change_5d": None},
        {"sector_display": "유틸리티", "rank": 1, "rank_change_1d": None},
    ]

    shifts = context.rank_shifts(rows, "sector_display")

    assert [(item["name"], item["change1d"], item["change5d"]) for item in shifts] == [("정보기술", 6, 6), ("금융", -3, None)]


def test_event_risks_are_only_those_on_the_trade_date():
    events = [{"event_time": "2026-12-04 08:30:00", "event": "Employment Situation", "source": "BLS"},
              {"event_time": "2026-12-08 08:30:00", "event": "Productivity and Costs", "source": "BLS"}]
    earnings = [{"report_date": "2026-12-04", "symbol": "AVGO", "name": "Broadcom", "timing": "장 마감 후"},
                {"report_date": "2026-12-08", "symbol": "AZO", "name": "AutoZone", "timing": "장 시작 전"}]

    risks = context.event_risks("2026-12-04", events, earnings)

    assert risks == [
        {"kind": "경제지표", "time": "08:30", "label": "Employment Situation", "source": "BLS"},
        {"kind": "실적", "time": "장 마감 후", "label": "Broadcom", "symbol": "AVGO"},
    ]


def test_estimated_earnings_dates_never_become_a_trading_risk():
    earnings = [{"report_date": "2026-12-04", "symbol": "AVGO", "name": "Broadcom", "timing": "시간 미정", "estimated": True}]
    assert context.event_risks("2026-12-04", [], earnings) == []
    flags = context.quality_flags({"earnings": {"ok": True, "estimated": True}})
    assert [flag["code"] for flag in flags] == ["earnings_missing"]


def test_quality_flags_name_each_weak_input():
    quality = {
        "prices": {"delisted_members_excluded": ["AES", "TECH"], "rounds": [{"unresolved_symbols": ["XYZ"]}]},
        "treasury_yields": {"matches_market_date": False},
        "calendars": {"bls": {"fallback_used": True}, "bea": {"fallback_used": False}},
        "news": {"failures": [{"feed": "Google News RSS"}]},
        "earnings": {"ok": False},
        "rotation_history": {"failures": [{"period": "5d"}]},
    }

    codes = [flag["code"] for flag in context.quality_flags(quality)]

    assert codes == ["delisted_excluded", "stale_symbols", "rates_other_session", "calendar_fallback",
                     "news_feed_failures", "earnings_missing", "rotation_incomplete"]


def test_clean_inputs_have_no_flags():
    assert context.quality_flags({"prices": {"rounds": [{"unresolved_symbols": []}]},
                                  "treasury_yields": {"matches_market_date": True}, "earnings": {"ok": True}}) == []


def test_theme_moves_are_passed_through_only_for_moving_themes():
    themes = [{"theme": "사이버보안", "move_window": "5일", "move_return": 0.083, "move_relative": 0.055,
               "move_cause": "원인 미확인", "move_headline": None, "move_url": None},
              {"theme": "방산", "move_window": None}]

    assert [move["theme"] for move in context.theme_moves(themes)] == ["사이버보안"]

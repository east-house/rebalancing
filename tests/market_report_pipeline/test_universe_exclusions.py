import math

import pandas as pd
import pytest

from market_report_pipeline import universe_exclusions as exclusions
from market_report_pipeline import us_market_report as market


def members(*tickers):
    return pd.DataFrame({"ticker": list(tickers), "sector": ["Utilities"] * len(tickers)})


SESSIONS = pd.to_datetime(["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-21"])


def stopped(latest, sessions=SESSIONS, limit=5):
    return exclusions.stopped_symbols({key: pd.Timestamp(day) for key, day in latest.items()}, sessions, limit)


def test_a_symbol_without_the_last_three_sessions_no_longer_trades():
    assert stopped({"IRDM": "2026-12-16"}) == {"IRDM": pd.Timestamp("2026-12-16")}


def test_one_or_two_missing_sessions_are_late_data():
    assert stopped({"LATE": "2026-12-17", "LATER": "2026-12-18"}) == {}


def test_reports_for_sessions_it_still_traded_keep_the_symbol():
    assert stopped({"IRDM": "2026-12-16"}, SESSIONS[:3]) == {}


def test_many_symbols_missing_at_once_are_an_outage_not_delistings():
    assert stopped({f"S{i}": "2026-12-01" for i in range(6)}) == {}
    assert stopped({"IRDM": "2026-12-16"}, SESSIONS[-2:]) == {}


def test_drops_stopped_members_without_mutating_the_membership():
    universe = members("A", "AES", "TECH")
    kept, excluded = exclusions.without_members(universe, {"AES", "ZZZ"})
    assert list(kept["ticker"]) == ["A", "TECH"] and excluded == ["AES"]
    assert list(universe["ticker"]) == ["A", "AES", "TECH"]


@pytest.mark.parametrize(
    ("data_cfg", "count", "required"),
    [
        ({"minimum_fresh_ratio": 0.99}, 550, 545),
        ({"minimum_fresh_ratio": 0.99}, 500, 495),  # no float round-up to 496
        ({"minimum_fresh_ratio": 0.99}, 552, 547),
        ({"minimum_fresh_ratio": 1.0}, 10, 10),
        ({"minimum_fresh_ratio": 0.99, "require_all_fresh_symbols": True}, 550, 550),
        ({"minimum_fresh_symbols": 552}, 550, 550),
        ({"minimum_fresh_symbols": 2}, 550, 2),
        ({}, 550, 490),
    ],
)
def test_required_fresh_symbols(data_cfg, count, required):
    assert market.required_fresh_symbol_count(data_cfg, count) == required


@pytest.mark.parametrize("ratio", [0, -0.1, 1.01, math.nan, "abc"])
def test_rejects_invalid_fresh_ratio(ratio):
    with pytest.raises(ValueError):
        market.required_fresh_symbol_count({"minimum_fresh_ratio": ratio}, 550)


def test_drops_stopped_theme_members_without_mutating_the_config():
    config = {"themes": {"우주·위성": {"proxy": "UFO", "members": ["RKLB", "IRDM"]}}}
    after, excluded = exclusions.without_theme_members(config, {"IRDM"})
    assert after["themes"]["우주·위성"] == {"proxy": "UFO", "members": ["RKLB"]} and excluded == ["IRDM"]
    assert config["themes"]["우주·위성"]["members"] == ["RKLB", "IRDM"]

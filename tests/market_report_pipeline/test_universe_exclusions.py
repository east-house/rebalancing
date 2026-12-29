import math

import pandas as pd
import pytest

from market_report_pipeline import universe_exclusions as exclusions
from market_report_pipeline import us_market_report as market


def members(*tickers):
    return pd.DataFrame({"ticker": list(tickers), "sector": ["Utilities"] * len(tickers)})


# AES (take-private) and TECH (Merck KGaA) stopped trading before the open of the 2026-12-02 session.
DELISTED = {"AES": "2026-12-02", "TECH": "2026-12-02"}


def test_excludes_members_from_the_first_session_without_trading():
    kept, excluded = exclusions.exclude_delisted_members(
        members("A", "AES", "TECH"), DELISTED, pd.Timestamp("2026-12-02"))

    assert list(kept["ticker"]) == ["A"]
    assert excluded == ["AES", "TECH"]


def test_keeps_members_for_sessions_they_still_traded():
    kept, excluded = exclusions.exclude_delisted_members(
        members("A", "AES", "TECH"), DELISTED, pd.Timestamp("2026-12-01"))

    assert list(kept["ticker"]) == ["A", "AES", "TECH"]
    assert excluded == []


def test_symbols_not_in_the_membership_are_ignored():
    kept, excluded = exclusions.exclude_delisted_members(members("A"), DELISTED, pd.Timestamp("2026-12-03"))

    assert list(kept["ticker"]) == ["A"]
    assert excluded == []


def test_does_not_mutate_the_membership_frame():
    universe = members("A", "AES")
    exclusions.exclude_delisted_members(universe, DELISTED, pd.Timestamp("2026-12-03"))

    assert list(universe["ticker"]) == ["A", "AES"]


@pytest.mark.parametrize("bad", [{"AES": "not-a-date"}, {"AES": None}, ["AES"]])
def test_rejects_malformed_exclusions(bad):
    with pytest.raises(ValueError):
        exclusions.exclude_delisted_members(members("AES"), bad, pd.Timestamp("2026-12-03"))


def test_missing_config_excludes_nothing():
    kept, excluded = exclusions.exclude_delisted_members(members("AES"), None, pd.Timestamp("2026-12-03"))

    assert list(kept["ticker"]) == ["AES"]
    assert excluded == []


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


def test_theme_members_leave_from_the_first_session_without_trading():
    config = {"delisted_symbols": {"IRDM": "2026-12-17"}, "themes": {"우주·위성": {"proxy": "UFO", "members": ["RKLB", "IRDM"]}}}

    before, none = exclusions.exclude_delisted_theme_members(config, pd.Timestamp("2026-12-16"))
    after, excluded = exclusions.exclude_delisted_theme_members(config, pd.Timestamp("2026-12-17"))

    assert before["themes"]["우주·위성"]["members"] == ["RKLB", "IRDM"] and none == []
    assert after["themes"]["우주·위성"]["members"] == ["RKLB"] and excluded == ["IRDM"]
    assert config["themes"]["우주·위성"]["members"] == ["RKLB", "IRDM"]

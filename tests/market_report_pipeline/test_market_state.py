from __future__ import annotations

import pandas as pd

from market_report_pipeline.market_state import (
    NO_LEADER,
    MarketFeatures,
    classify_risk,
    classify_state,
    interpretation,
    leader_qualifies,
)
from market_report_pipeline.relabel_market_reports import relabel_bundle, relabel_index
from market_report_pipeline.us_market_report import _has_split_like_jump, _history_rebased, build_sector_leadership


def features(**overrides: float) -> MarketFeatures:
    base = dict(
        sp500_drawdown_52w=-0.01, ndx_drawdown_52w=-0.02, sp500_ma50_gap=0.02, sp500_ma200_gap=0.08,
        sp500_return_20d=0.02, breadth_above_ma50=0.6, cap_vs_equal_weight_20d_gap=0.0, vix=15.0,
    )
    return MarketFeatures(**{**base, **overrides})


def test_broad_rally_near_the_high_is_rising_and_spreading() -> None:
    assert classify_state(features()) == "상승 확산"
    assert classify_risk(features()) == "낮음"


def test_rally_with_few_participants_is_concentrated() -> None:
    # 2026-10-07: S&P 500 at its high while only 29% of stocks were above their 50-day line.
    assert classify_state(features(breadth_above_ma50=0.29)) == "상승 집중"
    assert classify_risk(features(breadth_above_ma50=0.29)) == "보통"


def test_falling_index_with_steady_breadth_is_not_a_rally() -> None:
    # 2026-11-06: S&P 500 -5.9% from its high, below the 50-day line, VIX 28, breadth 62%.
    day = features(sp500_drawdown_52w=-0.059, ndx_drawdown_52w=-0.147, sp500_ma50_gap=-0.043,
                   sp500_ma200_gap=0.006, sp500_return_20d=-0.053, breadth_above_ma50=0.62, vix=28.2)
    assert classify_state(day) == "조정"
    assert classify_risk(day) == "높음"
    assert "나스닥100은 고점 대비 −14.7%" in interpretation("조정", day)


def test_tech_selloff_turns_a_shallow_pullback_into_a_correction() -> None:
    shallow = features(sp500_drawdown_52w=-0.03, sp500_ma50_gap=-0.01, sp500_return_20d=-0.01)
    assert classify_state(shallow) == "상승 중 눌림"
    assert classify_state(features(sp500_drawdown_52w=-0.03, sp500_ma50_gap=-0.01, sp500_return_20d=-0.01,
                                   ndx_drawdown_52w=-0.11)) == "조정"


def test_below_both_averages_or_ten_percent_down_is_a_downtrend() -> None:
    assert classify_state(features(sp500_ma50_gap=-0.06, sp500_ma200_gap=-0.02)) == "하락 추세"
    assert classify_state(features(sp500_drawdown_52w=-0.11, sp500_ma50_gap=0.01)) == "하락 추세"
    assert classify_risk(features(sp500_drawdown_52w=-0.11)) == "높음"


def test_recovery_states() -> None:
    assert classify_state(features(sp500_ma200_gap=-0.01)) == "반등 시도"
    assert classify_state(features(sp500_drawdown_52w=-0.06)) == "회복 시도"


def test_missing_values_do_not_raise() -> None:
    nan = float("nan")
    assert classify_state(features(sp500_drawdown_52w=nan, ndx_drawdown_52w=nan, vix=nan)) == "상승 확산"


def test_leader_must_be_rising_and_not_in_a_downtrend() -> None:
    assert leader_qualifies(0.05, "추세 진행")
    assert not leader_qualifies(-0.23, "추세 진행")
    assert not leader_qualifies(0.06, "하락 추세")
    assert not leader_qualifies(None, "추세 진행")


def test_rebased_history_is_detected_after_a_split() -> None:
    dates = pd.to_datetime(["2026-11-17", "2026-11-18", "2026-11-19"])
    cached = pd.DataFrame({"date": dates, "close": [797.2, 776.2, 755.2]})
    split = pd.DataFrame({"date": dates, "close": [99.65, 97.03, 94.39]})
    revised = pd.DataFrame({"date": dates, "close": [797.5, 776.0, 755.4]})
    assert _history_rebased(cached, split)
    assert not _history_rebased(cached, revised)
    assert not _history_rebased(pd.DataFrame(columns=["date", "close"]), split)


def _stock(ticker: str, return_20d: float, phase: str) -> dict:
    return {
        "ticker": ticker, "name": ticker, "sector": "Information Technology", "close": 100.0,
        "average_dollar_volume_20": 5e7, "return_1d": 0.0, "return_5d": 0.0, "return_20d": return_20d,
        "return_60d": return_20d, "volume_ratio_20": 1.0, "range_52w_position": 0.5, "chart_phase": phase,
        "rsi14": 50.0, "ma20_gap": 0.0, "above_ma20": True, "above_ma50": True, "above_ma200": True,
        "volatility_20d": 0.2,
    }


def test_group_without_a_rising_top_stock_shows_no_leader() -> None:
    stocks = pd.DataFrame([_stock("AAA", -0.10, "하락 추세"), _stock("BBB", -0.20, "하락 추세")])
    benchmark = pd.Series({"return_1d": 0.0, "return_5d": 0.0, "return_20d": 0.0, "return_60d": 0.0})
    sectors, leaders = build_sector_leadership(stocks, benchmark)
    assert sectors.iloc[0]["leader"] == NO_LEADER
    assert leaders.empty and "leader_score" in leaders.columns
    # The leader's own day move is published so the stock pages can show it next to the group's.
    assert "return_1d" in leaders.columns


def _bundle() -> dict:
    leader = {"company_ticker": "Taiwan Semi (TSM)", "group": "AI 반도체", "return_20d": -0.229, "chart_phase": "하락 추세"}
    keep = {"company_ticker": "Equinix (EQIX)", "group": "데이터센터", "return_20d": 0.069, "chart_phase": "기반 형성"}
    return {
        "displayDate": "2026-11-09",
        "marketDate": "2026-11-06",
        "indices": [{"name": "S&P 500", "ma50_gap": -0.043, "ma200_gap": 0.006}],
        "summary": {
            "state": {"state": "상승 확산", "risk_level": "높음", "sp500_return_20d": -0.053,
                      "breadth_above_ma50": 0.62, "cap_vs_equal_weight_20d_gap": -0.077, "vix": 28.2},
            "topSector": None,
            "weakestSector": None,
            "topTheme": {"theme": "AI 반도체", "leader": "Taiwan Semi (TSM)", "leader_phase": "하락 추세"},
        },
        "sectors": [],
        "themes": [{"theme": "AI 반도체", "leader": "Taiwan Semi (TSM)", "leader_phase": "하락 추세"},
                   {"theme": "데이터센터", "leader": "Equinix (EQIX)", "leader_phase": "기반 형성"}],
        "leaders": [leader, keep],
    }


def _history(peak: float, last: float) -> pd.Series:
    return pd.Series([peak, last], index=pd.to_datetime(["2026-10-06", "2026-11-06"]))


def test_relabel_bundle_rewrites_only_state_and_leaders() -> None:
    original = _bundle()
    result = relabel_bundle(original, _history(7819, 7354), _history(31225, 26630))
    assert original["summary"]["state"]["state"] == "상승 확산"  # input not mutated
    assert result["summary"]["state"]["state"] == "조정"
    assert result["summary"]["state"]["classification_version"] == 2
    assert result["stateRevision"] == {"version": 2, "previousState": "상승 확산", "previousRiskLevel": "높음", "removedLeaders": 1}
    assert [row["leader"] for row in result["themes"]] == [NO_LEADER, "Equinix (EQIX)"]
    assert result["summary"]["topTheme"]["leader"] == NO_LEADER
    assert [row["company_ticker"] for row in result["leaders"]] == ["Equinix (EQIX)"]
    assert (result["displayDate"], result["marketDate"]) == ("2026-11-09", "2026-11-06")
    assert relabel_bundle(result, _history(1, 1), _history(1, 1)) is result


def test_relabel_index_updates_state_and_risk_only() -> None:
    bundle = relabel_bundle(_bundle(), _history(7819, 7354), _history(31225, 26630))
    index = {"schemaVersion": 2, "reports": [{"displayDate": "2026-11-09", "marketDate": "2026-11-06", "state": "상승 확산", "riskLevel": "높음", "topSector": "x"}]}
    result = relabel_index(index, {"2026-11-09": bundle})
    assert result["reports"][0] == {"displayDate": "2026-11-09", "marketDate": "2026-11-06", "state": "조정", "riskLevel": "높음", "topSector": "x"}


def test_cache_mixing_unadjusted_and_adjusted_closes_is_detected() -> None:
    # ITA cache on 2026-11-30: 3:1 split, rows up to 2026-10-23 never adjusted.
    days = pd.to_datetime(["2026-10-21", "2026-10-22", "2026-10-23", "2026-10-26", "2026-10-27"])
    mixed = pd.DataFrame({"date": days, "close": [205.8, 204.5, 202.2, 69.1, 68.7]})
    clean = pd.DataFrame({"date": days, "close": [68.6, 68.2, 67.4, 69.1, 68.7]})
    reverse = pd.DataFrame({"date": days, "close": [10.0, 10.1, 10.2, 51.0, 50.5]})
    assert _has_split_like_jump(mixed)
    assert _has_split_like_jump(reverse)
    assert not _has_split_like_jump(clean)
    assert not _has_split_like_jump(pd.DataFrame(columns=["date", "close"]))

"""B-2 small theme baskets, B-6 weak leaders and B-7 cross-asset direction (12/03 session values)."""

from __future__ import annotations

from types import SimpleNamespace

import pandas as pd

from market_report_pipeline.market_state import (
    cross_asset_trend,
    leader_label,
    leader_strength,
    theme_basket_reliability,
    theme_label,
)
from market_report_pipeline.us_market_report import build_index_overview


def test_leaders_outside_a_rising_phase_are_weak() -> None:
    assert leader_strength("돌파 초기") == "강함"  # AWK, utilities
    assert leader_strength("상승 전환") == "강함"
    for phase in ("반등 시도", "추세 이탈", "기반 형성"):  # UPS, AMD, PWR on 12/03
        assert leader_strength(phase) == "약함"
    weak = SimpleNamespace(leader="United Parcel Service (UPS)", leader_strength="약함")
    assert leader_label(weak) == "United Parcel Service (UPS) (약한 대장주)"
    assert leader_label(SimpleNamespace(leader="강세 종목 없음", leader_strength="")) == "강세 종목 없음"
    assert leader_label(SimpleNamespace(leader="AWK")) == "AWK"  # older rows without the column


def test_small_theme_baskets_are_low_reliability() -> None:
    assert theme_basket_reliability(5) == "낮음"  # 로봇·자동화 on 12/03
    assert theme_basket_reliability(6) == "보통"
    row = SimpleNamespace(theme="로봇·자동화", proxy="BOTZ", members_available=5, basket_reliability="낮음")
    assert theme_label(row) == "로봇·자동화 (BOTZ) · 구성 5종목, 순위 신뢰도 낮음"
    assert theme_label(SimpleNamespace(theme="방산", proxy="ITA", members_available=7, basket_reliability="보통")) == "방산 (ITA)"


def test_cross_assets_get_direction_not_stock_phases() -> None:
    assert cross_asset_trend("^VIX", 0.1, 0.2) == "해당 없음"
    assert cross_asset_trend("UUP", 0.02, 0.01) == "상승 흐름"
    assert cross_asset_trend("GC=F", -0.01, -0.03) == "하락 흐름"
    assert cross_asset_trend("LQD", -0.01, 0.02) == "방향 혼조"
    assert cross_asset_trend("HYG", float("nan"), 0.02) == "판단 보류"


def test_index_overview_keeps_phases_for_indices_only() -> None:
    dates = pd.bdate_range("2025-01-01", periods=260)
    frames = [
        pd.DataFrame({"date": dates, "ticker": ticker, "open": close, "high": close, "low": close, "close": close, "volume": 1_000})
        for ticker, close in (("^GSPC", [100 + i for i in range(260)]), ("UUP", [50 + i * 0.1 for i in range(260)]), ("^VIX", [20.0] * 260))
    ]
    config = {"indices": {"S&P 500": "^GSPC"}, "risk_assets": {"US Dollar ETF proxy": "UUP", "VIX": "^VIX"}}

    indices, risks = build_index_overview(pd.concat(frames, ignore_index=True), config)

    assert indices["chart_phase"].iloc[0] not in ("상승 흐름", "하락 흐름", "방향 혼조")
    assert risks.set_index("ticker")["chart_phase"].to_dict() == {"UUP": "상승 흐름", "^VIX": "해당 없음"}

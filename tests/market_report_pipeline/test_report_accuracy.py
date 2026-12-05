"""Report accuracy fixes found in the 2026-11-20 review."""

from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from market_report_pipeline.market_state import MarketFeatures, interpretation
from market_report_pipeline.us_market_html_report import _driver_confirmation
from market_report_pipeline.news_classification import classify_topic as _news_topics
from market_report_pipeline.us_market_report import _chart_phase


def frame(closes: list[float]) -> pd.DataFrame:
    close = pd.Series(closes, dtype="float64")
    return pd.DataFrame({"close": close, "high": close * 1.01, "low": close * 0.99})


def test_uptrend_that_falls_below_its_50_day_line_is_a_trend_break() -> None:
    # Long rise keeps 20 > 50 > 200-day averages stacked; the last weeks drop below the 50-day line.
    rise = list(np.linspace(100, 160, 240))
    drop = list(np.linspace(160, 146, 12))
    assert _chart_phase(frame(rise + drop)) == "추세 이탈"
    assert _chart_phase(frame(rise)) in {"추세 진행", "과열 상승", "돌파 초기"}


def test_recovery_from_below_stays_a_rebound_not_a_trend_break() -> None:
    fall = list(np.linspace(160, 100, 220))
    bounce = list(np.linspace(100, 135, 30))
    assert _chart_phase(frame(fall + bounce)) != "추세 이탈"


@pytest.mark.parametrize(("headline", "topic"), [
    ("Citi warns a key stock-market signal is close to flashing red", "시장 일반"),
    ("Katie Stockton Charts Latest Market Choppiness", "시장 일반"),
    ("Social Security changes for 2027", "시장 일반"),
    ("Oil prices jump as OPEC cuts output", "원유"),
    ("Chipmakers slide after Nvidia results", "AI·반도체"),
    ("Russia-Ukraine war escalates", "지정학·방산"),
    ("US CPI rises 0.3% in October", "물가·금리"),
])
def test_news_topics_match_whole_words(headline: str, topic: str) -> None:
    assert _news_topics(headline)[0] == topic


def test_tiny_driver_moves_are_not_read_as_confirmation() -> None:
    assert _driver_confirmation(-0.02, 0.05, 0.004) == "변화 미미"  # 10-year yield -2bp
    assert _driver_confirmation(-0.001, 0.01, 0.011) == "변화 미미"  # WTI -0.1%
    assert _driver_confirmation(0.08, 0.05, 0.004) == "일치"
    assert _driver_confirmation(0.08, 0.05, -0.004) == "반대 반응"
    assert _driver_confirmation(float("nan"), 0.05, 0.004) == "자료 부족"


def features(**overrides: float) -> MarketFeatures:
    base = dict(sp500_drawdown_52w=-0.082, ndx_drawdown_52w=-0.151, sp500_ma50_gap=-0.061, sp500_ma200_gap=-0.022,
                sp500_return_20d=-0.064, breadth_above_ma50=0.49, cap_vs_equal_weight_20d_gap=-0.03, vix=28.4)
    return MarketFeatures(**{**base, **overrides})


def test_downtrend_note_names_the_condition_that_holds() -> None:
    # 2026-11-20: below both averages, -8.2% from the high (the 10% condition does not hold).
    assert interpretation("하락 추세", features()).startswith("S&P 500이 50일선과 200일선 아래로 내려와 하락 추세입니다.")
    assert interpretation("하락 추세", features(sp500_drawdown_52w=-0.12)).startswith("S&P 500이 50일선과 200일선 아래에 있고 고점 대비 10% 이상")
    assert interpretation("하락 추세", features(sp500_drawdown_52w=-0.12, sp500_ma50_gap=0.01, sp500_ma200_gap=0.01)).startswith("S&P 500이 고점 대비 10% 이상")

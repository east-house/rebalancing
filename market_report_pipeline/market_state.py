"""Market-state and leader rules shared by the daily report and the past-report relabel job.

Version 2 reads direction (drawdown from the 52-week high, 50/200-day position, 20-day return)
before participation (share of stocks above their 50-day average). Version 1 looked only at
participation and the 200-day line, so a falling index with steady breadth stayed "상승 확산".
These rules describe the market; they are not buy or sell signals.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

CLASSIFICATION_VERSION = 2

# Drawdown from the 52-week closing high.
CORRECTION_DRAWDOWN = -0.05
DOWNTREND_DRAWDOWN = -0.10
# Nasdaq 100 drawdown that marks a large-cap tech sell-off.
TECH_SELLOFF_DRAWDOWN = -0.10
# 20-day S&P 500 return that, below the 50-day line, counts as a correction.
CORRECTION_RETURN_20D = -0.03
BROAD_BREADTH = 0.55
NARROW_BREADTH = 0.45
WEAK_BREADTH = 0.40
CONCENTRATION_GAP = 0.03
HIGH_VIX = 25.0
ELEVATED_VIX = 18.0

NO_LEADER = "강세 종목 없음"
NO_LEADER_PHASE = "해당 없음"

STATE_NOTES = {
    "상승 확산": "지수가 고점 근처에서 50일선과 200일선 위에 있고, 상승이 다수 종목으로 퍼져 있습니다.",
    "상승 집중": "지수는 고점 근처지만 오르는 종목이 적거나 대형주가 지수를 끌고 있어, 상승의 폭이 좁습니다.",
    "상승 추세": "지수가 고점 근처에서 50일선과 200일선 위에 있습니다. 상승 참여 종목은 보통 수준입니다.",
    "상승 중 눌림": "200일선 위의 상승 구조는 유지되지만 지수가 50일선 아래로 내려와 단기 조정 중입니다.",
    "조정": "지수가 50일선 아래에서 고점 대비 의미 있게 내려와 있어 조정 국면입니다.",
    # The note says which of the two downtrend conditions holds (see _downtrend_note).
    "하락 추세": "S&P 500이 하락 추세입니다.",
    "반등 시도": "지수가 50일선은 회복했지만 아직 200일선 아래에 있어 반등을 확인하는 단계입니다.",
    "회복 시도": "지수가 50일선과 200일선을 회복했지만 아직 고점 대비 5% 이상 낮아 회복을 확인하는 단계입니다.",
}


@dataclass(frozen=True)
class MarketFeatures:
    sp500_drawdown_52w: float
    ndx_drawdown_52w: float
    sp500_ma50_gap: float
    sp500_ma200_gap: float
    sp500_return_20d: float
    breadth_above_ma50: float
    cap_vs_equal_weight_20d_gap: float
    vix: float


def _value(number: float | None, default: float = 0.0) -> float:
    if number is None:
        return default
    number = float(number)
    return number if math.isfinite(number) else default


def classify_state(features: MarketFeatures) -> str:
    drawdown = _value(features.sp500_drawdown_52w)
    tech = _value(features.ndx_drawdown_52w)
    gap50 = _value(features.sp500_ma50_gap)
    gap200 = _value(features.sp500_ma200_gap)
    return_20d = _value(features.sp500_return_20d)
    breadth = _value(features.breadth_above_ma50, 0.5)
    cap_gap = _value(features.cap_vs_equal_weight_20d_gap)
    if (gap50 < 0 and gap200 < 0) or drawdown <= DOWNTREND_DRAWDOWN:
        return "하락 추세"
    if gap50 < 0:
        corrected = drawdown <= CORRECTION_DRAWDOWN or tech <= TECH_SELLOFF_DRAWDOWN or return_20d <= CORRECTION_RETURN_20D
        return "조정" if corrected else "상승 중 눌림"
    if gap200 < 0:
        return "반등 시도"
    if drawdown <= CORRECTION_DRAWDOWN:
        return "회복 시도"
    if breadth >= BROAD_BREADTH and cap_gap < CONCENTRATION_GAP:
        return "상승 확산"
    if breadth < NARROW_BREADTH or cap_gap >= CONCENTRATION_GAP:
        return "상승 집중"
    return "상승 추세"


def classify_risk(features: MarketFeatures) -> str:
    vix = _value(features.vix)
    drawdown = _value(features.sp500_drawdown_52w)
    breadth = _value(features.breadth_above_ma50, 0.5)
    if vix >= HIGH_VIX or drawdown <= DOWNTREND_DRAWDOWN:
        return "높음"
    if vix >= ELEVATED_VIX or drawdown <= CORRECTION_DRAWDOWN or breadth < WEAK_BREADTH:
        return "보통"
    return "낮음"


def _pct(number: float) -> str:
    return f"{number * 100:+.1f}%".replace("-", "−")


def _downtrend_note(features: MarketFeatures) -> str:
    below = _value(features.sp500_ma50_gap) < 0 and _value(features.sp500_ma200_gap) < 0
    deep = _value(features.sp500_drawdown_52w) <= DOWNTREND_DRAWDOWN
    if below and deep:
        return "S&P 500이 50일선과 200일선 아래에 있고 고점 대비 10% 이상 내려와 하락 추세입니다."
    if deep:
        return "S&P 500이 고점 대비 10% 이상 내려와 하락 추세입니다."
    return "S&P 500이 50일선과 200일선 아래로 내려와 하락 추세입니다."


def interpretation(state: str, features: MarketFeatures) -> str:
    parts = [_downtrend_note(features) if state == "하락 추세" else STATE_NOTES[state]]
    position = (features.sp500_drawdown_52w, features.sp500_ma50_gap, features.sp500_ma200_gap)
    if all(math.isfinite(_value(value, math.nan)) for value in position):
        drawdown, gap50, gap200 = (float(value) for value in position)
        parts.append(f"S&P 500은 52주 고점 대비 {_pct(drawdown)}, 50일선 대비 {_pct(gap50)}, 200일선 대비 {_pct(gap200)}입니다.")
    tech = _value(features.ndx_drawdown_52w)
    if tech <= TECH_SELLOFF_DRAWDOWN:
        parts.append(f"나스닥100은 고점 대비 {_pct(tech)}로 대형 기술주 약세가 큽니다.")
    cap_gap = _value(features.cap_vs_equal_weight_20d_gap)
    if cap_gap >= 0.05:
        parts.append("시가총액 지수가 동일가중지수보다 크게 앞서 소수 대형주 의존도가 높습니다.")
    elif cap_gap <= -0.05:
        parts.append("동일가중지수가 시가총액 지수보다 강해 대형주보다 나머지 종목이 덜 약합니다.")
    if _value(features.vix) >= HIGH_VIX:
        parts.append("VIX가 25 이상으로 기대 변동성이 높습니다.")
    return " ".join(parts)


# Chart phases in which a stock is itself rising; any other qualified leader is shown as weak.
RISING_PHASES = frozenset({"돌파 초기", "추세 진행", "상승 중 눌림", "과열 상승", "상승 전환"})
WEAK_LEADER = "약함"
STRONG_LEADER = "강함"
# A theme basket with fewer members than this moves on one or two names; its ranking is low reliability.
MIN_RELIABLE_THEME_MEMBERS = 6
# Cross-assets are not stocks: their phase is direction only, read from the 50/200-day lines.
VOLATILITY_INDEXES = frozenset({"^VIX"})
CROSS_ASSET_UP = "상승 흐름"
CROSS_ASSET_DOWN = "하락 흐름"
CROSS_ASSET_MIXED = "방향 혼조"
CROSS_ASSET_NONE = "해당 없음"
CROSS_ASSET_UNKNOWN = "판단 보류"


def leader_strength(chart_phase: str) -> str:
    """Strong/weak label for a qualified leader: weak when it is not itself in a rising phase."""
    return STRONG_LEADER if str(chart_phase) in RISING_PHASES else WEAK_LEADER


def theme_basket_reliability(members_available: int) -> str:
    return "낮음" if int(members_available) < MIN_RELIABLE_THEME_MEMBERS else "보통"


def cross_asset_trend(ticker: str, ma50_gap: float | None, ma200_gap: float | None) -> str:
    """Direction of a bond, dollar, commodity or volatility series without the stock-chart phases."""
    if str(ticker) in VOLATILITY_INDEXES:
        return CROSS_ASSET_NONE
    short, long = _value(ma50_gap, math.nan), _value(ma200_gap, math.nan)
    if math.isnan(short) or math.isnan(long):
        return CROSS_ASSET_UNKNOWN
    if short > 0 and long > 0:
        return CROSS_ASSET_UP
    if short < 0 and long < 0:
        return CROSS_ASSET_DOWN
    return CROSS_ASSET_MIXED


def leader_label(row: object) -> str:
    """Leader text for tables: a leader not itself in a rising phase is named as weak (B-6)."""
    leader = str(getattr(row, "leader", ""))
    return f"{leader} (약한 대장주)" if str(getattr(row, "leader_strength", "")) == WEAK_LEADER else leader


def theme_label(row: object) -> str:
    """Theme name with its proxy; a small member basket is marked low reliability (B-2)."""
    label = f"{row.theme} ({row.proxy})"
    if str(getattr(row, "basket_reliability", "")) == "낮음":
        label += f" · 구성 {int(row.members_available)}종목, 순위 신뢰도 낮음"
    return label


def leader_qualifies(return_20d: float | None, chart_phase: str) -> bool:
    """A group's top-scoring stock is shown as its leader only when it is itself rising."""
    return _value(return_20d, -1.0) > 0 and str(chart_phase) != "하락 추세"

"""Number formats and state-aware sentences shared by the Markdown and HTML market reports.

The web page formats the same rows in ``src/features/market-report`` (counts with separators, rate
changes in %p, a dash for a missing value); these keep the downloadable reports consistent with it.
Sentences follow the actual market state and breadth instead of assuming a rally.
"""

from __future__ import annotations

import math
from typing import Any

from .market_state import BROAD_BREADTH, CONCENTRATION_GAP, NARROW_BREADTH

MISSING = "—"
COUNT_UNIT = "천 명"
MINUS = "−"


def _finite(value: Any) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def _digits(unit: str) -> int:
    return 0 if unit == COUNT_UNIT else 2


def macro_value_text(value: Any, unit: str) -> str:
    """``159,209천 명``, ``5.08%``; a missing value is a dash without a unit."""

    number = _finite(value)
    if number is None:
        return MISSING
    return f"{number:,.{_digits(unit)}f}{unit}"


def macro_change_text(change: Any, unit: str) -> str:
    """Signed change; a change in a rate (%) is in percentage points (%p)."""

    number = _finite(change)
    if number is None:
        return MISSING
    shown_unit = "%p" if unit == "%" else unit
    magnitude = f"{abs(number):,.{_digits(unit)}f}{shown_unit}"
    if number > 0:
        return f"+{magnitude}"
    if number < 0:
        return f"{MINUS}{magnitude}"
    return magnitude


def cap_gap_sentence(gap: Any) -> str:
    """S&P 500 (cap-weighted) minus equal-weight 20-day return, read in either direction."""

    number = _finite(gap)
    if number is None:
        return ""
    size = f"{abs(number) * 100:.1f}%p"
    if number >= CONCENTRATION_GAP:
        return f"시가총액 지수가 동일가중지수보다 20일간 {size} 앞서 소수 대형주가 지수를 끌어올리고 있습니다."
    if number <= -CONCENTRATION_GAP:
        return f"동일가중지수가 시가총액 지수보다 20일간 {size} 앞서 대형주보다 나머지 종목이 상대적으로 강합니다."
    if number == 0:
        return "시가총액 지수와 동일가중지수의 20일 수익률이 같습니다."
    leader = "시가총액 지수" if number > 0 else "동일가중지수"
    threshold = f"{CONCENTRATION_GAP * 100:.0f}%p"
    return f"{leader}가 {size} 앞섰지만 차이가 {threshold} 미만이라 대형주와 나머지 종목의 흐름이 크게 다르지 않습니다."


def _breadth_text(breadth: Any) -> str:
    number = _finite(breadth)
    return "" if number is None else f"(현재 {number * 100:.1f}%)"


def market_check_line(state: str, breadth: Any) -> str:
    """What would confirm or change the current market state on the next session."""

    ratio = f"50일선 위 종목 비율{_breadth_text(breadth)}"
    lines = {
        "하락 추세": f"S&P 500이 50일선을 되찾는지, {ratio}이 더 줄어드는지 확인",
        "조정": f"S&P 500이 50일선을 되찾는지, 반등할 때 동일가중지수와 {ratio}이 함께 개선되는지 확인",
        "상승 중 눌림": "S&P 500이 50일선 부근에서 지지되는지 확인. 이탈하면 조정 국면으로 넘어갈 수 있음",
        "반등 시도": f"S&P 500이 200일선 위에 안착하는지, {ratio}이 함께 늘어나는지 확인",
        "회복 시도": f"S&P 500이 52주 고점과의 거리를 좁히는지, {ratio}이 유지되는지 확인",
        "상승 확산": f"S&P 500이 고점권을 유지하는 동안 {ratio}이 유지되는지, 과열 대장주의 이격이 줄어드는지 확인",
        "상승 집중": f"S&P 500 상승이 동일가중지수와 {ratio}로 확산되는지 확인",
        "상승 추세": f"S&P 500이 20일선·50일선 위에서 추세를 유지하는지, {ratio}이 함께 유지되는지 확인",
    }
    return lines.get(state, "S&P 500의 이동평균선 위치와 50일선 위 종목 비율을 함께 확인")


def risk_check_line(vix: Any) -> str:
    number = _finite(vix)
    level = f"VIX {number:.2f}" if number is not None else "VIX"
    return f"{level}, 10년물 금리, 달러가 주가 방향과 엇갈리게 급변하는지 확인"


def _participation(breadth: Any) -> str:
    number = _finite(breadth)
    if number is None:
        return "상승 참여 종목 비율 자료는 없다"
    if number >= BROAD_BREADTH:
        return "상승에 참여하는 종목이 많은 편이다"
    if number < NARROW_BREADTH:
        return "상승에 참여하는 종목이 적은 편이다"
    return "상승에 참여하는 종목은 절반 수준이다"


def html_conclusion(state: str, breadth: Any, caution_text: str, top_sector: str, top_theme: str) -> str:
    """One-paragraph conclusion of the HTML report, built from the state and breadth on display."""

    watch = (
        f"섹터 중에서는 {top_sector}, 별도로 계산한 테마 중에서는 {top_theme}의 상대강도와 "
        "각 대장주 추세가 계속 확인되는지 보는 편이 핵심이다."
    )
    caution = (
        f"다만 경계 신호({caution_text})가 있어 지수 흐름만으로 판단하기보다 "
        if caution_text
        else "지수 흐름과 함께 "
    )
    return f"{state} 국면이고 {_participation(breadth)}. {caution}{watch}"

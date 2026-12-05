import math

import pytest

from market_report_pipeline import report_wording as wording


@pytest.mark.parametrize(
    ("value", "unit", "expected"),
    [
        (159209.0, "천 명", "159,209천 명"),
        (5.08, "%", "5.08%"),
        (3.48, "%p", "3.48%p"),
        (math.nan, "%", "—"),
        (None, "천 명", "—"),
    ],
)
def test_macro_value_text(value, unit, expected):
    assert wording.macro_value_text(value, unit) == expected


@pytest.mark.parametrize(
    ("change", "unit", "expected"),
    [
        (-6.0, "천 명", "−6천 명"),
        (1234.0, "천 명", "+1,234천 명"),
        (0.01, "%", "+0.01%p"),  # a change in a rate is in percentage points
        (-0.1, "%", "−0.10%p"),
        (0.0, "%p", "0.00%p"),
        (math.nan, "%p", "—"),  # no "N/A%p"
        (None, "%", "—"),
    ],
)
def test_macro_change_text(change, unit, expected):
    assert wording.macro_change_text(change, unit) == expected


@pytest.mark.parametrize(
    ("gap", "expected_part"),
    [
        (0.047, "소수 대형주가 지수를 끌어올리고"),
        (-0.052, "대형주보다 나머지 종목이 상대적으로 강합니다"),
        (-0.0216, "동일가중지수가 2.2%p 앞섰지만"),
        (0.012, "시가총액 지수가 1.2%p 앞섰지만"),
        (0.0, "같습니다"),
    ],
)
def test_cap_gap_sentence_reads_both_directions(gap, expected_part):
    assert expected_part in wording.cap_gap_sentence(gap)


def test_cap_gap_sentence_is_empty_without_data():
    assert wording.cap_gap_sentence(None) == ""
    assert wording.cap_gap_sentence(math.nan) == ""


@pytest.mark.parametrize("state", ["하락 추세", "조정", "상승 중 눌림", "반등 시도", "회복 시도"])
def test_market_check_in_weak_states_does_not_assume_a_rally(state):
    line = wording.market_check_line(state, 0.64)

    assert "상승이" not in line
    assert line.startswith("S&P 500")


def test_market_check_reports_breadth():
    assert "64.0%" in wording.market_check_line("조정", 0.64)


def test_market_check_in_concentrated_rally_asks_for_broadening():
    assert "확산되는지" in wording.market_check_line("상승 집중", 0.40)


def test_market_check_unknown_state_is_generic():
    line = wording.market_check_line("", None)

    assert "S&P 500" in line and "%" not in line


def test_risk_check_is_direction_neutral():
    line = wording.risk_check_line(18.46)

    assert "18.46" in line and "상승과 반대" not in line


@pytest.mark.parametrize(
    ("breadth", "expected"),
    [(0.64, "상승에 참여하는 종목이 많은 편"), (0.50, "절반 수준"), (0.30, "상승에 참여하는 종목이 적은 편")],
)
def test_conclusion_follows_breadth(breadth, expected):
    text = wording.html_conclusion("조정", breadth, "", "유틸리티 (Utilities)", "사이버보안")

    assert expected in text
    assert text.startswith("조정 국면이고")


def test_conclusion_without_caution_axes_is_grammatical():
    text = wording.html_conclusion("상승 추세", 0.6, "", "산업재", "방산")

    assert "신호가 있어" not in text and "없음 신호" not in text


def test_conclusion_names_caution_axes():
    text = wording.html_conclusion("조정", 0.6, "물가 상방 압력", "산업재", "방산")

    assert "경계 신호(물가 상방 압력)" in text

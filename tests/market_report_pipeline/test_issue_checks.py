import pytest

from market_report_pipeline.issue_checks import checked_brief, numbers_supported
from market_report_pipeline.issue_sources import Sentence

ATTACK = Sentence("1.1", "The United States launches an attack on Havana Harbor in Cuba, injuring one person.", "2026 attack", "Wikipedia", "https://example.com/a", "CC BY-SA 4.0")
REASON = Sentence("1.2", "Trump said the targets held drone facilities, which Cuba denied.", "2026 attack", "Wikipedia", "https://example.com/a", "CC BY-SA 4.0")
KOREAN = {"headline": "미국, 쿠바 아바나항 공격", "what": "미국이 아바나항을 공격해 1명이 다쳤다.", "why": "트럼프 대통령은 드론 시설이 있다고 주장했다.", "next": ""}


def brief(changes=None, topic="전쟁·분쟁", what=(ATTACK,), why=(REASON,)):
    return checked_brief(topic, {**KOREAN, **(changes or {})}, {"what": list(what), "why": list(why), "next": []})


def test_a_brief_carries_its_sentences_and_sources():
    result, problems = brief()
    assert problems == []
    assert result == {"topic": "전쟁·분쟁", **KOREAN, "sources": [
        {"title": "2026 attack", "publisher": "Wikipedia", "url": "https://example.com/a", "license": "CC BY-SA 4.0"}]}


def test_the_page_title_supports_a_date():
    minutes = Sentence("7.1", "Participants judged that increases would be appropriate.", "Minutes, December 8-9, 2026", "Federal Reserve", "https://example.com/m")
    korean = {"headline": "연준, 금리 추가 인상 검토", "what": "12월 회의에서 위원들은 금리 인상이 적절하다고 봤다.", "why": ""}
    assert brief(korean, "연준·금리", (minutes,), ())[1] == []
    assert brief({**korean, "what": "11월 회의에서 위원들은 금리 인상이 적절하다고 봤다."}, "연준·금리", (minutes,), ())[0] is None


def test_a_reason_without_support_is_left_out_and_reported():
    result, problems = brief(why=())
    assert result["why"] == "" and problems == ["전쟁·분쟁 why: no source sentence"]
    assert brief({"why": "드론 시설 30곳이 있다고 주장했다."})[0]["why"] == ""


@pytest.mark.parametrize("arguments", [{"what": ()}, {"topic": "없는 주제"}, {"topic": ["x"]}, {"changes": {"what": ""}}, {"changes": {"what": "가" * 101}}])
def test_an_event_that_cannot_be_shown_drops_the_issue(arguments):
    result, problems = brief(**arguments)
    assert result is None and problems


@pytest.mark.parametrize("headline", ["쿠바 공격 뉴스", "미국의 쿠바 공격 소식", "공격", "미국, 쿠바 아바나항 대규모 공격", "미국, 쿠바 공격에 증시 급락", "미국, 쿠바 32곳 공격"])
def test_empty_exaggerated_or_unsupported_headlines_are_refused(headline):
    assert brief({"headline": headline})[0] is None


@pytest.mark.parametrize("korean, english, supported", [
    ("최대 157억 달러", "up to $15.7 billion", True),
    ("1조 5700억 달러", "$1.57 trillion", True),
    ("570억 달러", "$15.7 billion", False),
    ("4~4.25%로 0.25%p 인상", "1/4 percentage point to 4 to 4-1/4 percent", True),
    ("0.5%p 인상", "an increase of 50 basis points", True),
    ("12월 28일 창고 4곳", "On December 28, four warehouses", True),
    ("3천만 달러", "$30 million", True),
    ("2억 5천만 달러", "$250 million", True),
    ("50억 달러", "a $5bn deal", True),
    ("2천억 달러", "$200 billion", True),
    ("5천만 달러", "$5 million", False),
    ("3명 사망", "two people were killed", False),
])
def test_numbers_must_stand_in_the_english(korean, english, supported):
    assert numbers_supported(korean, english) is supported

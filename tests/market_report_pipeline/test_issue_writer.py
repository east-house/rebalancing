import pytest

from market_report_pipeline import issue_writer as writer
from market_report_pipeline.issue_sources import Sentence

ATTACK = Sentence("1.1", "The United States launches an attack on Havana Harbor in Cuba, injuring one person.", "2026 attack", "Wikipedia", "https://example.com/a", "CC BY-SA 4.0")
REASON = Sentence("1.2", "Trump said the targets held drone facilities, which Cuba denied.", "2026 attack", "Wikipedia", "https://example.com/a", "CC BY-SA 4.0")
FLIGHTS = Sentence("2.1", "Airlines cancel flights to Cuba.", "Flights", "Reuters", "https://example.com/b")
DEAL = Sentence("3.1", "Oracle lines up to $15.7 billion for chips.", "Deal", "Reuters", "https://example.com/c")
SENTENCES = [ATTACK, REASON, FLIGHTS, DEAL]
ALL_TRUE = {"headline": True, "what": True, "why": True, "next": True}


def chat_with(*answers):
    replies = iter(answers)
    return lambda system, user: next(replies)


def brief(korean, check=ALL_TRUE, what=ATTACK, why=REASON):
    story = {"topic": "전쟁·분쟁", "what": [what], "why": [why], "next": []}
    return writer.accepted_brief(story, korean, check)


def test_a_brief_carries_checked_sentences_and_their_sources():
    briefs, audit = writer.write_issue_briefs(SENTENCES, chat_with(
        {"stories": [{"topic": "전쟁·분쟁", "what": ["1.1"], "why": ["1.2"], "next": ["9.9"]}]},
        {"items": [{"headline": "미국, 쿠바 아바나항 공격", "what": "미국이 아바나항을 공격해 1명이 다쳤다.", "why": "트럼프 대통령은 드론 시설이 있다고 주장했다.", "next": ""}]},
        {"checks": [ALL_TRUE]},
    ), "2026-12-28 to 2026-12-31")
    assert audit == {"picked": 1, "written": 1}
    assert briefs[0]["headline"] == "미국, 쿠바 아바나항 공격"
    assert briefs[0]["next"] == ""
    assert briefs[0]["sources"] == [{"title": "2026 attack", "publisher": "Wikipedia", "url": "https://example.com/a", "license": "CC BY-SA 4.0"}]


def test_a_failed_reason_is_left_out_and_a_failed_event_drops_the_issue():
    korean = {"headline": "미국, 쿠바 아바나항 공격", "what": "미국이 아바나항을 공격했다.", "why": "쿠바가 먼저 공격했다.", "next": ""}
    assert brief(korean, {**ALL_TRUE, "why": False})["why"] == ""
    assert brief(korean, {**ALL_TRUE, "what": False}) is None
    assert brief(korean, {**ALL_TRUE, "headline": False}) is None
    assert brief(korean, None) is None


@pytest.mark.parametrize("headline", ["쿠바 공격 뉴스", "미국의 쿠바 공격 소식", "공격", "미국, 쿠바 아바나항 대규모 공격", "미국, 쿠바 공격에 증시 급락", "미국, 쿠바 32곳 공격"])
def test_empty_exaggerated_or_unsupported_headlines_are_refused(headline):
    assert brief({"headline": headline, "what": "미국이 아바나항을 공격했다.", "why": "", "next": ""}) is None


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
    assert writer.numbers_supported(korean, english) is supported


def test_one_event_makes_one_story():
    stories = writer.picked_stories({"stories": [
        {"topic": "전쟁·분쟁", "what": ["1.1"]},
        {"topic": "시장 일반", "what": ["2.1"]},  # flights to Cuba: the same event
        {"topic": "전쟁·분쟁", "what": ["1.2"]},  # the topic is taken
        {"topic": "없는 주제", "what": ["3.1"]},
    ]}, SENTENCES)
    assert [(story["topic"], story["what"][0].id) for story in stories] == [("전쟁·분쟁", "1.1"), ("시장 일반", "3.1")]


@pytest.mark.parametrize("stories", [3, "1.1", [None, 5], [{"topic": "원유", "what": 9.9}], [{"topic": ["x"], "what": None}]])
def test_answers_of_the_wrong_shape_pick_nothing(stories):
    assert writer.picked_stories({"stories": stories}, SENTENCES) == []


def test_an_unquoted_sentence_number_still_counts():
    assert writer.picked_stories({"stories": [{"topic": "원유", "what": 1.1}]}, SENTENCES)[0]["what"] == [ATTACK]


def test_no_story_means_no_further_calls():
    assert writer.write_issue_briefs(SENTENCES, chat_with({"stories": []}), "") == ([], {"picked": 0, "written": 0})


def test_the_writer_needs_both_settings():
    assert writer.chat_from_environment({"R2_ACCOUNT_ID": "a"}) is None
    assert writer.chat_from_environment({"R2_ACCOUNT_ID": "a", "CLOUDFLARE_AI_TOKEN": "t"}) is not None


def test_errors_never_carry_the_token(monkeypatch):
    class Refused:
        ok, status_code = False, 429
    monkeypatch.setattr(writer.requests, "post", lambda *args, **kwargs: Refused())
    with pytest.raises(writer.WriterError) as caught:
        writer.workers_ai_chat("account", "secret-token")("s", "u")
    assert str(caught.value) == "HTTP 429"


@pytest.mark.parametrize("content", ["no json", "{broken", None])
def test_unreadable_answers_are_errors(content):
    with pytest.raises(writer.WriterError):
        writer.parse_json(content)
    assert writer.parse_json('```json\n{"a": 1}\n```') == {"a": 1}

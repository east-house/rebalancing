"""Korean issue briefs (headline, what happened, why, what follows) from sourced English sentences.

A language model on Cloudflare Workers AI does three small jobs: it picks sentence ids, puts the
picked sentences into Korean, and compares the Korean with the English. It never supplies facts:
an id that does not exist is dropped, a number that is not in the English drops its field, and a
field that fails the comparison is dropped. An issue whose headline or first sentence fails is left
out, and the web page falls back to its figure-based wording. The free daily allowance ends in an
error, not a charge, and any error only means a report without briefs.
"""
from __future__ import annotations

import json
import logging
import os
import re
from collections.abc import Callable, Sequence
from typing import Any

import requests

from .issue_sources import Sentence

LOGGER = logging.getLogger(__name__)

MODEL = "@cf/openai/gpt-oss-120b"
API = "https://api.cloudflare.com/client/v4/accounts/{account}/ai/run/{model}"
TIMEOUT_SECONDS = 90
MAX_TOKENS = 4000
MAX_ISSUES = 3
FIELDS = ("what", "why", "next")
HEADLINE_LENGTH = (6, 32)
FIELD_MAX_LENGTH = 100
TOPICS = ("전쟁·분쟁", "관세·무역", "연준·금리", "물가·금리", "고용", "원유", "AI·반도체", "사이버보안", "데이터센터",
          "우주·위성", "원전·전력망", "로봇·자동화", "바이오테크", "지정학·방산", "금융·보험", "기업실적", "시장 일반")
#: Words that say only that there is news; a headline must say what happened.
EMPTY_WORDS = re.compile(r"뉴스|소식|이슈|관련")

#: Strong Korean words, allowed only when the English is as strong.
STRONG_WORDS = (
    (re.compile(r"급락|급등|폭락|폭등"), re.compile(r"plung|tumbl|plummet|crash|slump|soar|surg|skyrocket|jump|rout", re.I)),
    (re.compile(r"대규모|초대형|사상 최대"), re.compile(r"\blarge|massive|\bmajor\b|largest|biggest|record", re.I)),
)
#: Names that many unrelated stories share; any other shared name marks two stories as one event.
COMMON_NAMES = frozenset("United States U.S US American America Trump President Federal Reserve Committee Participants "
                         "December January Stock Market Street Wall The A In On An With".split())

Chat = Callable[[str, str], dict[str, Any]]

PICK_PROMPT = f"""You choose the {MAX_ISSUES} most important, clearly different stories of the day for US markets and the economy from numbered sentences grouped by page.
Priority: 1) war, attacks, sanctions, tariffs involving the US or major economies 2) the Fed, rates, inflation, jobs 3) a new event at a major company or industry. Skip stock picks, price targets, lists of tickers, one stock's daily move, opinion columns, crime and accidents. Choose fewer than {MAX_ISSUES} if there are not enough.
For each story give sentence ids only:
- what: 1 sentence reporting the event itself (who did what, where, when; not later speeches or reactions). For central bank minutes: the sentence on what officials expect next.
- why: 1 sentence giving the actor's own stated reason or justification; if there is none, the cause ([] if no sentence does)
- next: 1 sentence on the other government's or company's official response, or the next step ([] if none; protests and opinion polls do not count)
The event itself must have happened inside the period given at the top. An older event that is only mentioned again (a past hack, a past ruling) is not a story of the day; minutes or a report released inside the period are.
Everything that follows from one event (flight bans, protests, market reactions) belongs to that one story. Each story needs its own topic. Skip foreign market round-ups and forecasts.
Never use an id twice. Never combine sentences about different events. topic is exactly one of: {", ".join(TOPICS)}.
Output JSON only: {{"stories":[{{"topic":"","what":["1.2"],"why":["1.4"],"next":["2.1"]}}]}}"""

WRITE_PROMPT = """영어 문장을 한국 경제신문 문체의 한국어로 옮긴다. 주어진 영어 문장에 있는 내용만 쓰고 사실, 날짜, 원인, 전망을 더하지 않는다.
- 불확실한 표현(could, may, reported, allegedly)과 말한 사람은 살린다: "~라고 주장했다", "~할 수 있다고 봤다".
- fall/drop=하락, rise=상승. "급락·급등·폭락"은 영어가 plunge, tumble, soar처럼 강할 때만 쓴다.
- 누가 누구에게 무엇을 했는지 바꾸지 않는다. 숫자와 단위는 정확히 옮긴다($15.7 billion = 157억 달러, 4 to 4-1/4 percent = 4~4.25%).
- 나라, 사람, 회사 이름은 한국 신문 표기로 쓴다(Havana=아바나, Oracle=오라클). Trump는 "트럼프 대통령".
- page는 문장이 실린 자료의 제목이다. 의사록이면 what을 "연준 위원 거의 전원은 ~라고 판단했다"처럼 쓰고 headline에는 앞으로의 방향을 쓴다.
- participants=위원, target range for the federal funds rate=기준금리, further increases=추가 인상, SEP=연준 경제전망, 25 basis points=0.25%p.
- what, why, next: 각각 완결된 한 문장, 20~55자, "~했다/~이다"체. 긴 영어 문장은 핵심만 남긴다. 빈 항목은 "".
- headline: what의 핵심을 담은 신문 제목, 12~24자. 행위자와 행동이 드러나게 쓴다(예: "미군, 쿠바 아바나항 공습"). "뉴스·소식·이슈·관련"은 쓰지 않는다.
JSON만 출력: {"items":[{"headline":"","what":"","why":"","next":""}]}"""

CHECK_PROMPT = """Compare each Korean field with its English source. The Korean headline's source is english.what; english.page names the document it stands in.
true when the Korean states nothing that the English does not, and keeps who did what to whom, numbers and uncertainty. A shorter Korean version that leaves details out is true. Judge meaning, not style. An empty field is true.
Output JSON only: {"checks":[{"headline":true,"what":true,"why":true,"next":true}]}"""


class WriterError(RuntimeError):
    """The model could not be used; the message never carries the token or the response body."""


def parse_json(content: Any) -> dict[str, Any]:
    if isinstance(content, dict):
        return content
    text = str(content or "")
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end <= start:
        raise WriterError("the model returned no JSON")
    try:
        value = json.loads(text[start:end + 1])
    except ValueError as error:
        raise WriterError("the model returned broken JSON") from error
    if not isinstance(value, dict):
        raise WriterError("the model returned no JSON object")
    return value


def message_content(result: dict[str, Any]) -> Any:
    choices = result.get("choices")
    if choices:
        return (choices[0].get("message") or {}).get("content")
    return result.get("response")


def workers_ai_chat(account: str, token: str) -> Chat:
    def chat(system: str, user: str) -> dict[str, Any]:
        body = {"messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
                "temperature": 0.1, "max_tokens": MAX_TOKENS}
        try:
            response = requests.post(API.format(account=account, model=MODEL), json=body, timeout=TIMEOUT_SECONDS,
                                     headers={"Authorization": f"Bearer {token}"})
        except requests.RequestException as error:
            raise WriterError(f"request failed: {type(error).__name__}") from None
        if not response.ok:
            raise WriterError(f"HTTP {response.status_code}")
        try:
            result = response.json().get("result") or {}
        except ValueError as error:
            raise WriterError("the response was not JSON") from error
        return parse_json(message_content(result))
    return chat


def chat_from_environment(environment: dict[str, str] | None = None) -> Chat | None:
    """None when the account or the token is not set: the report is then published without briefs."""
    values = os.environ if environment is None else environment
    account, token = values.get("R2_ACCOUNT_ID", "").strip(), values.get("CLOUDFLARE_AI_TOKEN", "").strip()
    return workers_ai_chat(account, token) if account and token else None


_WORDS = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
          "first": 1, "second": 2, "third": 3, "thirds": 3, "half": 0.5, "dozen": 12}
_MONTHS = {name: number for number, name in enumerate(
    ("january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"), 1)}
_SCALES = {"thousand": 1e3, "k": 1e3, "million": 1e6, "mln": 1e6, "m": 1e6, "billion": 1e9, "bln": 1e9, "bn": 1e9, "b": 1e9,
           "trillion": 1e12, "tn": 1e12, "t": 1e12}
_KOREAN_SCALES = {"조": 1e12, "천억": 1e11, "억": 1e8, "천만": 1e7, "백만": 1e6, "만": 1e4, "천": 1e3}
_KOREAN_PART = re.compile(r"(\d+(?:\.\d+)?)(조|천억|억|천만|백만|만|천)?")


def english_numbers(text: str) -> set[float]:
    """Every number the English states, with fractions, words, months and scaled amounts."""
    lowered = text.lower().replace(",", "")
    found = {float(value) for value in re.findall(r"\d+(?:\.\d+)?", lowered)}
    for whole, top, bottom in re.findall(r"(?:(\d+)[- ])?(\d+)/(\d+)", lowered):
        if float(bottom):
            found.add(float(whole or 0) + float(top) / float(bottom))
    for value, scale in re.findall(r"(\d+(?:\.\d+)?)[- ]?(thousand|million|billion|trillion|mln|bln|bn|tn|[kmbt])\b", lowered):
        found.add(float(value) * _SCALES[scale])
    for value in re.findall(r"(\d+(?:\.\d+)?) basis points?", lowered):
        found.add(float(value) / 100)
    words = set(re.findall(r"[a-z]+", lowered))
    return found | {float(value) for word, value in {**_WORDS, **_MONTHS}.items() if word in words}


def korean_numbers(text: str) -> set[float]:
    """Numbers of a Korean sentence; the parts of one amount ("1조 5700억", "2억 5천만") are added up."""
    found: list[float] = []
    previous: tuple[int, float] | None = None  # where the last scaled part ended, and its scale
    compact = text.replace(",", "")
    for part in _KOREAN_PART.finditer(compact):
        scale = _KOREAN_SCALES.get(part.group(2), 1.0)
        amount = float(part.group(1)) * scale
        joined = previous is not None and not compact[previous[0]:part.start()].strip() and 1 < scale < previous[1]
        found = [*found[:-1], found[-1] + amount] if joined else [*found, amount]
        previous = (part.end(), scale) if scale > 1 else None
    return set(found)


def numbers_supported(korean: str, english: str) -> bool:
    stated = english_numbers(english)
    return all(any(abs(value - known) <= 1e-6 * max(1.0, known) for known in stated) for value in korean_numbers(korean))


def _names(sentences: Sequence[Sentence]) -> set[str]:
    return {name.rstrip(".") for sentence in sentences for name in re.findall(r"\b[A-Z][\w.]+", sentence.text)} - COMMON_NAMES


def _same_event(story: dict[str, Any], others: Sequence[dict[str, Any]]) -> bool:
    """A general story that names the same place or firm as an earlier one is a part of that event."""
    return story["topic"] == "시장 일반" and any(_names(story["what"]) & _names(other["what"]) for other in others)


def picked_stories(answer: dict[str, Any], sentences: Sequence[Sentence]) -> list[dict[str, Any]]:
    """The chosen stories with their sentences; unknown ids, repeated ids and repeated topics are dropped."""
    known = {sentence.id: sentence for sentence in sentences}
    used: set[str] = set()
    stories = []
    offered = answer.get("stories")
    for raw in offered if isinstance(offered, list) else []:
        if not isinstance(raw, dict):
            continue
        parts: dict[str, list[Sentence]] = {}
        for field in FIELDS:
            ids = raw.get(field) or []
            ids = ids if isinstance(ids, list) else [ids]
            fresh = [str(value) for value in dict.fromkeys(map(str, ids)) if str(value) in known and str(value) not in used]
            used.update(fresh)
            parts[field] = [known[value] for value in fresh]
        topic = raw.get("topic") if raw.get("topic") in TOPICS else "시장 일반"
        story = {"topic": topic, **parts}
        if parts["what"] and all(other["topic"] != topic for other in stories) and not _same_event(story, stories):
            stories.append(story)
    return stories[:MAX_ISSUES]


def _english(story: dict[str, Any]) -> dict[str, str]:
    return {"page": story["what"][0].title,
            **{field: " ".join(sentence.text for sentence in story[field]) for field in FIELDS}}


def _sources(story: dict[str, Any], kept: Sequence[str]) -> list[dict[str, str]]:
    pages = {(sentence.url, sentence.title): sentence for field in kept for sentence in story[field]}
    return [{"title": item.title, "publisher": item.publisher, "url": item.url,
             **({"license": item.license} if item.license else {})} for item in pages.values()]


def accepted_brief(story: dict[str, Any], korean: Any, check: Any) -> dict[str, Any] | None:
    """The fields that pass every test; None when the headline or the first sentence does not."""
    if not isinstance(korean, dict) or not isinstance(check, dict):
        return None
    source_text = _english(story)
    text = {field: " ".join(str(korean.get(field) or "").split()) for field in ("headline", *FIELDS)}

    def passes(field: str, source: str) -> bool:
        exaggerated = any(korean.search(text[field]) and not english.search(source) for korean, english in STRONG_WORDS)
        return (bool(text[field] and source) and not exaggerated and check.get(field) is True
                and numbers_supported(text[field], source))

    headline_fits = HEADLINE_LENGTH[0] <= len(text["headline"]) <= HEADLINE_LENGTH[1]
    if not headline_fits or EMPTY_WORDS.search(text["headline"]) or not passes("headline", f"{source_text['page']} {source_text['what']}"):
        return None
    kept = [field for field in FIELDS if len(text[field]) <= FIELD_MAX_LENGTH and passes(field, source_text[field])]
    if "what" not in kept:
        return None
    return {"topic": story["topic"], "headline": text["headline"], **{field: text[field] if field in kept else "" for field in FIELDS},
            "sources": _sources(story, kept)}


def _items(answer: dict[str, Any], key: str, count: int) -> list[Any]:
    values = answer.get(key)
    values = values if isinstance(values, list) else []
    return [*values, *[None] * count][:count]


def write_issue_briefs(sentences: Sequence[Sentence], chat: Chat, period: str) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Up to three briefs and what happened on the way (for the report's quality record).
    ``period`` names the days whose events count, as the caller's report dates give them."""
    listing: list[str] = [f"Period: {period}"]
    page = None
    for sentence in sentences:
        if (sentence.url, sentence.title) != page:
            page = (sentence.url, sentence.title)
            listing.append(f"\n# {sentence.title} ({sentence.publisher})")
        listing.append(f"{sentence.id}: {sentence.text}")
    stories = picked_stories(chat(PICK_PROMPT, "\n".join(listing)), sentences)
    if not stories:
        return [], {"picked": 0, "written": 0}
    english = [_english(story) for story in stories]
    korean = _items(chat(WRITE_PROMPT, json.dumps(english, ensure_ascii=False)), "items", len(stories))
    pairs = [{"english": source, "korean": written} for source, written in zip(english, korean, strict=True)]
    checks = _items(chat(CHECK_PROMPT, json.dumps(pairs, ensure_ascii=False)), "checks", len(stories))
    briefs = [brief for story, written, check in zip(stories, korean, checks, strict=True)
              if (brief := accepted_brief(story, written, check))]
    return briefs, {"picked": len(stories), "written": len(briefs)}

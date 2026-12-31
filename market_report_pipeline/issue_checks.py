"""Tests a written Korean issue must pass before it is published: each field stands on English source
sentences, states no number they do not state, and is not stronger than they are. A field that
fails is dropped; an issue whose headline or first sentence fails is left out.
"""
from __future__ import annotations

import re
from collections.abc import Mapping, Sequence
from typing import Any

from .issue_sources import Sentence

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


def _sources(evidence: Mapping[str, Sequence[Sentence]], kept: Sequence[str]) -> list[dict[str, str]]:
    pages = {(sentence.url, sentence.title): sentence for field in kept for sentence in evidence[field]}
    return [{"title": item.title, "publisher": item.publisher, "url": item.url,
             **({"license": item.license} if item.license else {})} for item in pages.values()]


def _source_text(sentences: Sequence[Sentence]) -> str:
    """The sentences after the titles of their pages, which often carry the date."""
    titles = dict.fromkeys(sentence.title for sentence in sentences)
    return " ".join([*titles, *(sentence.text for sentence in sentences)])


def _problem(korean: str, english: str, longest: int) -> str | None:
    if not korean:
        return "empty"
    if not english:
        return "no source sentence"
    if len(korean) > longest:
        return f"longer than {longest} characters"
    if any(strong.search(korean) and not support.search(english) for strong, support in STRONG_WORDS):
        return "stronger than the source"
    return None if numbers_supported(korean, english) else "a number is not in the source"


def checked_brief(topic: Any, korean: Mapping[str, str], evidence: Mapping[str, Sequence[Sentence]]
                  ) -> tuple[dict[str, Any] | None, list[str]]:
    """The publishable brief (None when it must be left out) and what was wrong with the draft."""
    if topic not in TOPICS:
        return None, ["unknown topic"]
    english = {field: _source_text(evidence[field]) for field in FIELDS}
    headline = korean["headline"]
    found = {"headline": _problem(headline, english["what"], HEADLINE_LENGTH[1]),
             **{field: _problem(korean[field], english[field], FIELD_MAX_LENGTH) for field in FIELDS}}
    if not found["headline"] and (len(headline) < HEADLINE_LENGTH[0] or EMPTY_WORDS.search(headline)):
        found["headline"] = "does not say what happened"
    # An empty reason or next step is no mistake: the sources may not state one.
    problems = [f"{topic} {field}: {problem}" for field, problem in found.items()
                if problem and not (field in FIELDS[1:] and problem == "empty")]
    if found["headline"] or found["what"]:
        return None, problems
    kept = [field for field in FIELDS if not found[field]]
    return {"topic": topic, "headline": headline, **{field: korean[field] if field in kept else "" for field in FIELDS},
            "sources": _sources(evidence, kept)}, problems

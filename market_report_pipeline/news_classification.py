"""Headline topic, tone, and topic-balanced selection for the market report's news section.

Topics are scored instead of taking the first keyword hit: a weak keyword such as "AI" (which also
appears in "AI safety" for insurers) only wins when nothing stronger matches, and the names and
tickers of configured theme members tie a headline to its theme. Tone reads inflected verbs
("tumbles", "slid", "selloff") as whole words, so a headline that says how prices moved is not
left "혼합·중립". Selection caps each topic so one feed cannot fill the whole list.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any, Mapping, Sequence

import pandas as pd

GENERAL_TOPIC = "시장 일반"
GENERAL_AFFECTED = "미국 주식시장"
GENERAL_INTERPRETATION = "지수·금리·시장 폭의 실제 반응과 함께 해석"

STRONG_WEIGHT = 2
WEAK_WEIGHT = 1
# A theme member's name or ticker is as specific as a strong keyword.
MEMBER_WEIGHT = 2
# Shorter tickers, and tickers that are English words, are too ambiguous to match in headlines.
MIN_TICKER_LENGTH = 3
AMBIGUOUS_TICKERS = frozenset({"PATH", "ARM", "SYM", "NOW", "ALL", "KEY"})
CORPORATE_SUFFIXES = re.compile(r"\s+(?:USA|Holdings?|Inc\.?|Corp\.?|Corporation|Technologies|Co\.?)$")

DEFAULT_PER_TOPIC_CAP = 4


@dataclass(frozen=True)
class TopicRule:
    topic: str
    strong: tuple[str, ...]
    affected: str
    interpretation: str
    weak: tuple[str, ...] = ()
    # Phrases that use this topic's words in another sense; they are cut before scoring.
    ignore: tuple[str, ...] = ()
    # The theme (config key) whose prices confirm or contradict news on this topic.
    theme: str | None = None


# Wars that are not armed conflicts; "war" in them says nothing about 전쟁·분쟁 or 방산.
FIGURATIVE_WARS = ("trade war", "tariff war", "price war", "bidding war", "chip war", "war chest")

WEEKDAYS = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")

TOPIC_RULES: tuple[TopicRule, ...] = (
    # First, so a headline that names both an attack and what it moved (oil) is about the attack.
    TopicRule("전쟁·분쟁", ("war", "attack", "attacked", "attacking", "airstrike", "air strike", "military strike",
                         "strike on", "strikes on", "invasion", "invade", "invaded", "ceasefire", "truce", "blockade",
                         "geopolitical", "geopolitical tension"),
              "에너지·방산·항공", "유가·금·변동성이 함께 움직였는지 확인", weak=("strike", "tension"),
              ignore=(*FIGURATIVE_WARS, "heart attack", "cyber attack", "strike price", "strike on pay",
                      "strike on wage", "dockworkers strike", "workers strike", "union strike", "labor strike",
                      "pilots strike", *(f"strike on {day}" for day in WEEKDAYS))),
    TopicRule("물가·금리", ("cpi", "inflation", "ppi", "pce", "consumer prices", "producer prices"),
              "금융·성장주", "물가 서프라이즈가 금리 경로를 바꾸는지 확인"),
    TopicRule("연준·금리", ("fomc", "monetary policy", "fed chair", "powell", "rate cut", "rate hike",
                         "interest rate", "fed minutes"),
              "기술·금융·부동산", "연준 경로 변화와 2년물 금리 반응 확인"),
    TopicRule("고용", ("jobs report", "payroll", "nonfarm", "unemployment", "jobless claim", "labor market",
                     "job losses", "job gains"),
              "경기민감·소비", "고용 강도와 경기·금리 기대의 조합 확인"),
    TopicRule("원유", ("oil", "crude", "opec", "brent", "wti"),
              "에너지·운송·소비", "유가 방향과 에너지 이익·물가 부담을 함께 확인"),
    TopicRule("관세·무역", ("tariff", "trade war", "tariff war", "trade deal", "trade talks", "sanction", "embargo",
                         "export control", "export curb", "export ban"),
              "수출입 기업·반도체", "관세·수출 규제가 닿는 업종과 물가 부담 확인"),
    TopicRule("AI·반도체", ("semiconductor", "chip", "chipmaker", "nvidia", "openai", "ai spending", "ai stock"),
              "정보기술·데이터센터", "실적·수요 근거와 밸류에이션 과열 여부 확인",
              weak=("ai", "artificial intelligence"), theme="AI 반도체"),
    TopicRule("사이버보안", ("cybersecurity", "cyberattack", "cyber", "hack", "hacker", "data breach", "ransomware"),
              "정보기술", "수요 증가와 개별 기업의 실적 연결 여부 확인", theme="사이버보안"),
    TopicRule("데이터센터", ("data center", "datacenter", "hyperscaler"),
              "정보기술·유틸리티·리츠", "설비투자 계획과 전력·장비 수요가 실제 주문으로 이어지는지 확인",
              theme="데이터센터"),
    TopicRule("우주·위성", ("space", "satellite", "rocket"),
              "산업재·통신", "수주·발사 일정과 테마 가격 확산 여부 확인", theme="우주·위성"),
    TopicRule("원전·전력망", ("nuclear", "uranium", "power grid", "electricity demand"),
              "유틸리티·산업재", "전력 수요·정책·원자재 가격의 지속성 확인", theme="원전·전력망"),
    TopicRule("로봇·자동화", ("robot", "robotics", "humanoid", "automation"),
              "산업재·정보기술", "수주·도입 사례가 실적 전망으로 이어지는지 확인", theme="로봇·자동화"),
    TopicRule("바이오테크", ("biotech", "fda", "clinical trial", "drugmaker", "obesity drug"),
              "헬스케어", "임상·허가 결과가 개별 종목을 넘어 업종으로 번지는지 확인", theme="바이오테크"),
    TopicRule("지정학·방산", ("war", "missile", "defense", "defence", "geopolitical", "military", "pentagon"),
              "방산·에너지", "사건성 급등과 실제 수주·원가 영향을 구분", ignore=FIGURATIVE_WARS, theme="방산"),
    TopicRule("금융·보험", ("bank", "lender", "insurance", "insurer", "credit card"),
              "금융", "금리·신용 환경 변화가 금융주 이익에 미치는 영향 확인"),
    TopicRule("기업실적", ("earnings", "revenue", "guidance", "profit", "quarterly results"),
              "해당 기업·동종업계", "실적과 가이던스가 섹터 전반으로 확산되는지 확인"),
)

# Base words match with a regular inflection (s, es, d, ed, ing); irregular forms are listed.
NEGATIVE_WORDS = ("fall", "fell", "fallen", "falling", "drop", "dropped", "dropping", "slump", "tumble", "tumbling",
                  "slide", "slid", "sliding", "sink", "sank", "plunge", "plunging", "plummet", "selloff", "sell-off",
                  "hammer", "slam", "slammed", "sour", "miss", "fear", "worry", "worries", "doubt", "concern",
                  "warn", "losses", "weak", "weaker", "downgrade", "downgrading", "lower", "retreat", "crash",
                  "whiplash", "fragile")
POSITIVE_WORDS = ("rally", "rallies", "rallied", "surge", "surging", "gain", "rise", "rose", "rising", "jump",
                  "soar", "climb", "advance", "advancing", "beat", "beats", "record", "upgrade", "upgrading",
                  "rebound", "recover", "strong", "stronger", "boost", "win", "wins", "won", "higher", "ease",
                  "easing", "cooling")
NEGATIVE_PHRASES = ("hot inflation", "sharply lower")
POSITIVE_PHRASES = ("sharply higher", "cut rates")


def _phrase_pattern(phrase: str) -> str:
    """Whole word or phrase, with an optional plural ending."""
    return r"\b" + re.escape(phrase) + r"(?:s|es)?\b"


def _phrases(phrases: Sequence[str]) -> re.Pattern[str] | None:
    if not phrases:
        return None
    return re.compile("|".join(_phrase_pattern(phrase.lower()) for phrase in phrases))


def _inflected(words: Sequence[str]) -> re.Pattern[str]:
    return re.compile(r"\b(?:" + "|".join(map(re.escape, words)) + r")(?:s|es|d|ed|ing)?\b")


_NEGATIVE = _inflected(NEGATIVE_WORDS)
_POSITIVE = _inflected(POSITIVE_WORDS)
_NEGATIVE_PHRASES = _phrases(NEGATIVE_PHRASES)
_POSITIVE_PHRASES = _phrases(POSITIVE_PHRASES)


@dataclass(frozen=True)
class CompiledTopic:
    rule: TopicRule
    strong: re.Pattern[str] | None
    weak: re.Pattern[str] | None
    ignore: re.Pattern[str] | None
    names: re.Pattern[str] | None  # lower-cased company names
    tickers: re.Pattern[str] | None  # case-sensitive tickers


def headline_name(name: str) -> str:
    """Company name as headlines write it ("Rocket Lab USA" → "Rocket Lab")."""

    return CORPORATE_SUFFIXES.sub("", name.strip())


def theme_members(themes: Mapping[str, Any] | None) -> dict[str, list[str]]:
    members: dict[str, list[str]] = {}
    for theme, spec in (themes or {}).items():
        if isinstance(spec, Mapping):
            members[str(theme)] = [str(symbol) for symbol in spec.get("members", [])]
    return members


def _single_theme_members(members: Mapping[str, list[str]], theme: str | None) -> list[str]:
    counts: dict[str, int] = {}
    for symbols in members.values():
        for symbol in set(symbols):
            counts[symbol] = counts.get(symbol, 0) + 1
    return [symbol for symbol in members.get(theme or "", []) if counts.get(symbol) == 1]


def compile_topics(
    themes: Mapping[str, Any] | None = None,
    symbol_names: Mapping[str, str] | None = None,
) -> tuple[CompiledTopic, ...]:
    """Topic rules plus the names and tickers of each theme's members.

    A member that belongs to several themes (Lockheed Martin: 우주·위성 and 방산) is skipped,
    since its name alone cannot tell which theme a headline is about.
    """

    members = theme_members(themes)
    names = symbol_names or {}
    compiled = []
    for rule in TOPIC_RULES:
        own = _single_theme_members(members, rule.theme)
        member_names = [headline_name(str(names[symbol])) for symbol in own if symbol in names]
        member_names = [name for name in member_names if len(name) >= MIN_TICKER_LENGTH]
        tickers = [s for s in own if len(s) >= MIN_TICKER_LENGTH and s not in AMBIGUOUS_TICKERS]
        compiled.append(
            CompiledTopic(
                rule=rule,
                strong=_phrases(rule.strong),
                weak=_phrases(rule.weak),
                ignore=_phrases(rule.ignore),
                names=_phrases(member_names),
                tickers=re.compile(r"\b(?:" + "|".join(map(re.escape, tickers)) + r")\b") if tickers else None,
            )
        )
    return tuple(compiled)


DEFAULT_TOPICS = compile_topics()


def _matches(pattern: re.Pattern[str] | None, text: str) -> set[str]:
    return set() if pattern is None else {match.group(0).lower() for match in pattern.finditer(text)}


def _count(pattern: re.Pattern[str] | None, text: str) -> int:
    return len(_matches(pattern, text))


def topic_score(topic: CompiledTopic, title: str) -> int:
    """A word counts once even when it is both a keyword and a member name ("Nvidia")."""

    lower = title.lower()
    if topic.ignore is not None:
        lower = topic.ignore.sub(" ", lower)
    strong = _matches(topic.strong, lower)
    members = (_matches(topic.names, lower) | _matches(topic.tickers, title)) - strong
    return len(strong) * STRONG_WEIGHT + _count(topic.weak, lower) * WEAK_WEIGHT + len(members) * MEMBER_WEIGHT


def classify_topic(title: str, topics: Sequence[CompiledTopic] = DEFAULT_TOPICS) -> tuple[str, str, str]:
    """(topic, affected assets, interpretation); the highest score wins, ties go to rule order."""

    best: TopicRule | None = None
    best_score = 0
    for topic in topics:
        score = topic_score(topic, title)
        if score > best_score:
            best, best_score = topic.rule, score
    if best is None:
        return GENERAL_TOPIC, GENERAL_AFFECTED, GENERAL_INTERPRETATION
    return best.topic, best.affected, best.interpretation


def news_tone(title: str) -> str:
    lower = title.lower()
    negative = _count(_NEGATIVE, lower) + _count(_NEGATIVE_PHRASES, lower)
    positive = _count(_POSITIVE, lower) + _count(_POSITIVE_PHRASES, lower)
    if positive > negative:
        return "긍정 가능"
    if negative > positive:
        return "부정 가능"
    return "혼합·중립"


def topic_theme(topic: str) -> str | None:
    """The theme whose prices are checked against news on this topic."""

    return next((rule.theme for rule in TOPIC_RULES if rule.topic == topic), None)


def theme_topic(theme: str) -> str | None:
    return next((rule.topic for rule in TOPIC_RULES if rule.theme == theme), None)


def select_balanced(frame: pd.DataFrame, max_items: int, per_topic_cap: int = DEFAULT_PER_TOPIC_CAP) -> pd.DataFrame:
    """Top rows in the frame's order, at most ``per_topic_cap`` per topic.

    When the capped rows cannot fill ``max_items`` (only one or two topics that day), the best
    remaining rows fill the rest, so a quiet day still shows a full list.
    """

    if frame.empty or max_items <= 0:
        return frame.head(0)
    position_in_topic = frame.groupby("topic", sort=False).cumcount()
    chosen = frame.loc[position_in_topic < per_topic_cap].head(max_items)
    if len(chosen) < max_items:
        rest = frame.loc[~frame.index.isin(chosen.index)].head(max_items - len(chosen))
        chosen = pd.concat([chosen, rest])
    return frame.loc[frame.index.isin(chosen.index)]

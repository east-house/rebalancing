"""Large theme moves and whether the collected news explains them.

A theme that moves far from the S&P 500 (2%p in a day, or 5%p over five sessions) gets a
targeted news search by its members' names. The report then shows the related headline, or says
plainly that no collected article explains the move, instead of leaving a +8% week unexplained.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any, Mapping, Sequence

import pandas as pd

from .news_classification import STRONG_WEIGHT, CompiledTopic, headline_name, theme_members, theme_topic, topic_score

NOTABLE_DAY_GAP = 0.02  # theme 1-day return minus the S&P 500's
NOTABLE_WEEK_RELATIVE = 0.05  # theme 5-day return relative to the S&P 500
MAX_QUERY_NAMES = 5
# Google News answered 429 to one of five queries on 2026-12-04; search only the largest moves.
MAX_MOVE_QUERIES = 3

DAY = "1일"
WEEK = "5일"
EXPLAINED = "관련 뉴스 있음"
UNEXPLAINED = "원인 미확인"
MOVE_COLUMNS = ("move_window", "move_return", "move_relative", "move_cause", "move_news_count",
                "move_headline", "move_url")


@dataclass(frozen=True)
class ThemeMove:
    theme: str
    window: str
    move: float
    relative: float


def _finite(value: Any) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def notable_theme_moves(themes: pd.DataFrame, spx_return_1d: Any) -> tuple[ThemeMove, ...]:
    """Themes whose day (preferred) or five-session move stands out from the S&P 500."""

    spx = _finite(spx_return_1d)
    moves = []
    for _, row in themes.iterrows():
        day = _finite(row.get("return_1d"))
        if day is not None and spx is not None and abs(day - spx) >= NOTABLE_DAY_GAP:
            moves.append(ThemeMove(str(row["theme"]), DAY, day, day - spx))
            continue
        week = _finite(row.get("return_5d"))
        week_relative = _finite(row.get("relative_5d"))
        if week is not None and week_relative is not None and abs(week_relative) >= NOTABLE_WEEK_RELATIVE:
            moves.append(ThemeMove(str(row["theme"]), WEEK, week, week_relative))
    return tuple(moves)


def move_news_queries(
    moves: Sequence[ThemeMove],
    config: Mapping[str, Any],
    recency: str,
) -> list[str]:
    """Google News queries naming each moving theme's members, e.g. ``"CrowdStrike" OR ... when:3d``.

    ``recency`` is the same ``when:`` window the configured queries already use; this adds
    searches, it does not change which articles the report's news window keeps.
    """

    members = theme_members(config.get("themes"))
    names = config.get("symbol_names") or {}
    queries = []
    largest = sorted(moves, key=lambda move: abs(move.relative), reverse=True)[:MAX_MOVE_QUERIES]
    for move in largest:
        quoted = [f'"{headline_name(str(names[symbol]))}"' for symbol in members.get(move.theme, []) if symbol in names]
        if quoted:
            queries.append(f"({' OR '.join(quoted[:MAX_QUERY_NAMES])}) stock {recency}")
    return queries


def move_topics(moves: Sequence[ThemeMove]) -> set[str]:
    return {topic for move in moves if (topic := theme_topic(move.theme))}


def _related(news: pd.DataFrame, topic: CompiledTopic | None, topic_name: str | None) -> pd.DataFrame:
    if news.empty:
        return news
    same_topic = news["topic"].astype(str).eq(topic_name or "")
    names_match = (
        # A weak keyword alone ("AI" in a Tesla article) does not tie an article to the move.
        news["title"].astype(str).map(lambda title: topic_score(topic, title) >= STRONG_WEIGHT)
        if topic is not None
        else pd.Series(False, index=news.index)
    )
    return news.loc[same_topic | names_match]


def annotate_theme_moves(
    themes: pd.DataFrame,
    moves: Sequence[ThemeMove],
    news: pd.DataFrame,
    topics: Sequence[CompiledTopic],
) -> pd.DataFrame:
    """Theme rows plus the move columns; rows without a notable move keep them empty."""

    by_topic = {topic.rule.topic: topic for topic in topics}
    found: dict[str, dict[str, Any]] = {}
    for move in moves:
        topic_name = theme_topic(move.theme)
        related = _related(news, by_topic.get(topic_name or ""), topic_name)
        lead = related.iloc[0] if not related.empty else None
        found[move.theme] = {
            "move_window": move.window,
            "move_return": move.move,
            "move_relative": move.relative,
            "move_cause": EXPLAINED if lead is not None else UNEXPLAINED,
            "move_news_count": len(related),
            "move_headline": "" if lead is None else str(lead["title"]),
            "move_url": "" if lead is None else str(lead["url"]),
        }
    blank = {column: None for column in MOVE_COLUMNS}
    rows = [{**blank, **found.get(str(theme), {})} for theme in themes["theme"]]
    return pd.concat([themes.reset_index(drop=True), pd.DataFrame(rows, columns=list(MOVE_COLUMNS))], axis=1)


def _signed_pct(value: Any) -> str:
    number = _finite(value)
    return "—" if number is None else f"{number:+.1%}".replace("-", "−")


def move_text(row: Mapping[str, Any]) -> str:
    """``사이버보안 5일 +8.3% (S&P 500 대비 +5.6%p)``."""

    relative = _finite(row.get("move_relative"))
    relative_text = "—" if relative is None else f"{relative * 100:+.1f}%p".replace("-", "−")
    return f"{row.get('theme')} {row.get('move_window')} {_signed_pct(row.get('move_return'))} (S&P 500 대비 {relative_text})"


def cause_text(row: Mapping[str, Any]) -> str:
    if row.get("move_cause") == EXPLAINED:
        return f"관련 뉴스 {int(_finite(row.get('move_news_count')) or 0)}건 — 원문으로 인과관계를 확인"
    return "원인 미확인 — 수집한 뉴스에 관련 기사가 없어 수급·개별 종목 이슈 가능성을 따로 확인"


def related_article(row: Mapping[str, Any]) -> tuple[str, str] | None:
    """(headline, url) of the related article; a CSV read back turns an empty cell into NaN."""

    headline, url = row.get("move_headline"), row.get("move_url")
    if not isinstance(headline, str) or not headline or not isinstance(url, str) or not url:
        return None
    return headline, url


def moved_rows(themes: pd.DataFrame) -> pd.DataFrame:
    """Theme rows with a notable move; empty for reports built before these columns existed."""

    if "move_window" not in themes.columns:
        return themes.head(0)
    return themes.loc[themes["move_window"].notna() & themes["move_window"].astype(str).ne("")]

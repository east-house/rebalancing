"""Large theme moves get a targeted news search and an explicit cause status."""

from __future__ import annotations

import math

import pandas as pd

from market_report_pipeline import theme_moves as moves
from market_report_pipeline.news_classification import compile_topics

CONFIG = {
    "themes": {
        "사이버보안": {"proxy": "CIBR", "members": ["PANW", "CRWD", "FTNT"]},
        "AI 반도체": {"proxy": "SMH", "members": ["NVDA"]},
        "방산": {"proxy": "ITA", "members": ["RTX"]},
    },
    "symbol_names": {"PANW": "Palo Alto Networks", "CRWD": "CrowdStrike", "FTNT": "Fortinet", "NVDA": "Nvidia"},
}
TOPICS = compile_topics(CONFIG["themes"], CONFIG["symbol_names"])


def themes_frame() -> pd.DataFrame:
    # 2026-12-03: CIBR +0.9% on the day but +8.3% over five sessions; SMH -2.5% on the day.
    return pd.DataFrame({
        "theme": ["사이버보안", "AI 반도체", "방산"],
        "return_1d": [0.009, -0.025, 0.008],
        "return_5d": [0.083, 0.067, 0.067],
        "relative_5d": [0.0555, 0.0394, 0.0396],
    })


def test_notable_moves_prefer_the_day_and_fall_back_to_the_week():
    found = moves.notable_theme_moves(themes_frame(), 0.0006)

    assert [(m.theme, m.window) for m in found] == [("사이버보안", "5일"), ("AI 반도체", "1일")]
    assert math.isclose(found[1].relative, -0.0256)


def test_no_benchmark_return_still_checks_the_week():
    found = moves.notable_theme_moves(themes_frame(), float("nan"))

    assert [m.theme for m in found] == ["사이버보안"]


def test_queries_name_the_members_and_keep_the_recency():
    found = moves.notable_theme_moves(themes_frame(), 0.0006)

    queries = moves.move_news_queries(found, CONFIG, "when:3d")

    assert queries[0] == '("Palo Alto Networks" OR "CrowdStrike" OR "Fortinet") stock when:3d'
    assert queries[1] == '("Nvidia") stock when:3d'
    rocket = moves.move_news_queries(found[:1], {"themes": {"사이버보안": {"members": ["RKLB"]}},
                                                 "symbol_names": {"RKLB": "Rocket Lab USA"}}, "when:3d")
    assert rocket == ['("Rocket Lab") stock when:3d']
    assert moves.move_topics(found) == {"사이버보안", "AI·반도체"}


def test_move_with_related_news_and_move_without():
    found = moves.notable_theme_moves(themes_frame(), 0.0006)
    news = pd.DataFrame({
        "title": ["CrowdStrike jumps after earnings beat", "Fed holds rates",
                  "Tesla Stock Angle in AI Mobility and Space Starts With These 3 Names"],
        "url": ["https://example.test/crwd", "https://example.test/fed", "https://example.test/tsla"],
        # The member name links CrowdStrike under another topic; "AI" alone does not link Tesla.
        "topic": ["기업실적", "연준·금리", "우주·위성"],
    })

    result = moves.annotate_theme_moves(themes_frame(), found, news, TOPICS)

    cyber, chips, defense = (result.iloc[i] for i in range(3))
    assert cyber["move_cause"] == moves.EXPLAINED and cyber["move_news_count"] == 1
    assert moves.related_article(cyber) == ("CrowdStrike jumps after earnings beat", "https://example.test/crwd")
    assert chips["move_cause"] == moves.UNEXPLAINED and moves.related_article(chips) is None
    assert pd.isna(defense["move_window"])
    assert moves.moved_rows(result)["theme"].tolist() == ["사이버보안", "AI 반도체"]


def test_texts_read_the_move_and_its_status():
    row = {"theme": "사이버보안", "move_window": "5일", "move_return": 0.083, "move_relative": 0.0555,
           "move_cause": moves.UNEXPLAINED}

    assert moves.move_text(row) == "사이버보안 5일 +8.3% (S&P 500 대비 +5.5%p)"
    assert moves.cause_text(row).startswith("원인 미확인")
    assert moves.move_text({**row, "move_return": -0.031, "move_relative": -0.025}).endswith("−3.1% (S&P 500 대비 −2.5%p)")


def test_rows_read_back_from_csv_and_old_reports():
    assert moves.related_article({"move_headline": float("nan"), "move_url": float("nan")}) is None
    assert moves.moved_rows(themes_frame()).empty  # built before the move columns existed


def test_no_news_marks_every_move_unexplained():
    found = moves.notable_theme_moves(themes_frame(), 0.0006)
    empty = pd.DataFrame(columns=["title", "url", "topic"])

    result = moves.annotate_theme_moves(themes_frame(), found, empty, TOPICS)

    assert set(moves.moved_rows(result)["move_cause"]) == {moves.UNEXPLAINED}

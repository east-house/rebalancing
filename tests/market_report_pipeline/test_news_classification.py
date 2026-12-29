"""Headline topics and tone, using headlines from the 2026-12-03 and 2026-12-04 reports."""

from __future__ import annotations

import pandas as pd
import pytest

from market_report_pipeline import news_classification as news

THEMES = {
    "사이버보안": {"proxy": "CIBR", "members": ["PANW", "CRWD", "FTNT"]},
    "우주·위성": {"proxy": "UFO", "members": ["RKLB", "LMT"]},
    "방산": {"proxy": "ITA", "members": ["LMT", "RTX"]},
    "AI 반도체": {"proxy": "SMH", "members": ["NVDA", "ARM"]},
}
NAMES = {"PANW": "Palo Alto Networks", "CRWD": "CrowdStrike", "FTNT": "Fortinet", "RKLB": "Rocket Lab USA",
         "LMT": "Lockheed Martin", "RTX": "RTX", "NVDA": "Nvidia", "ARM": "Arm Holdings"}
TOPICS = news.compile_topics(THEMES, NAMES)


@pytest.mark.parametrize(("headline", "topic"), [
    # "AI" alone is weak; the insurance wording decides.
    ("KBWP: P&C Insurance Stocks Offer AI Safety, Relative Strength, And Value - Seeking Alpha", "금융·보험"),
    ("Tesla Stock Angle in AI Mobility and Space Starts With These 3 Names", "우주·위성"),
    # Equal scores keep the rule order (inflation before Nvidia); "Nvidia" is not counted twice.
    ("November Monthly Roundup: Blue Wave, Hot Inflation and Nvidia Whiplash", "물가·금리"),
    ("AI spending doubts hammer Wall Street as Nvidia leads tech selloff", "AI·반도체"),
    ("AI stocks to buy now", "AI·반도체"),
    ("US suffers surprise job losses in November, but labor market not unraveling", "고용"),
    ("Why has the stock market's most famous predictor failed?", "시장 일반"),
])
def test_topic_scores_pick_the_specific_topic(headline, topic):
    assert news.classify_topic(headline, TOPICS)[0] == topic


def test_member_names_and_tickers_tie_a_headline_to_its_theme():
    assert news.classify_topic("CrowdStrike and Palo Alto Networks jump after results", TOPICS)[0] == "사이버보안"
    assert news.classify_topic("Fortinet shares extend gains", TOPICS)[0] == "사이버보안"
    assert news.classify_topic("RKLB stock rises overnight", TOPICS)[0] == "우주·위성"


def test_member_in_two_themes_and_word_tickers_are_not_used():
    assert news.classify_topic("Lockheed Martin shares rise", TOPICS)[0] == "시장 일반"
    assert news.classify_topic("Investors take the safe PATH", news.compile_topics(
        {"로봇·자동화": {"members": ["PATH"]}}, {"PATH": "UiPath"}))[0] == "시장 일반"


def test_without_theme_config_keywords_still_classify():
    assert news.classify_topic("Chipmakers slide after Nvidia results")[0] == "AI·반도체"


@pytest.mark.parametrize(("headline", "tone"), [
    ("Nvidia shares tumble and US markets slide on ongoing AI concerns", "부정 가능"),
    ("Stocks End Sharply Lower on Tech Worries and Weak US Payrolls", "부정 가능"),
    ("Rocket Lab Rises 5%, AST SpaceMobile Advances 4% as Space Stocks Extend a Weeklong Rally", "긍정 가능"),
    ("Fed interest rate outlook set to test US stocks' fragile rebound", "혼합·중립"),
    ("Redwire vs. Rocket Lab: Which Space Infrastructure Is a Better Buy for 2027?", "혼합·중립"),
    # Words that only contain a tone word are not read as one.
    ("Missile maker wins contract", "긍정 가능"),
    ("Winter outlook for retailers", "혼합·중립"),
])
def test_tone_reads_inflected_words(headline, tone):
    assert news.news_tone(headline) == tone


def test_topic_theme_round_trip():
    assert news.topic_theme("지정학·방산") == "방산"
    assert news.topic_theme("AI·반도체") == "AI 반도체"
    assert news.topic_theme("고용") is None
    assert news.theme_topic("데이터센터") == "데이터센터"


def _frame(topics):
    return pd.DataFrame({"topic": topics, "title": [f"t{i}" for i in range(len(topics))]})


def test_balanced_selection_caps_each_topic():
    chosen = news.select_balanced(_frame(["우주"] * 10 + ["고용", "연준"]), 6, per_topic_cap=4)

    assert chosen["topic"].tolist() == ["우주"] * 4 + ["고용", "연준"]


def test_balanced_selection_fills_a_one_topic_day():
    chosen = news.select_balanced(_frame(["우주"] * 10), 6, per_topic_cap=4)

    assert chosen.index.tolist() == list(range(6))  # full list, original ranking order


def test_balanced_selection_handles_empty_input():
    assert news.select_balanced(_frame([]), 12).empty


@pytest.mark.parametrize(("headline", "topic"), [
    # Headlines of 2026-12-28 and earlier reports that used to fall under 시장 일반.
    ("Wall Street ends lower as Cuba attack dampens risk appetite - Reuters", "전쟁·분쟁"),
    ("Stocks Settle Lower on US-China Tensions and US Strike on Cuba - TradingView", "전쟁·분쟁"),
    ("Cruise line stocks fall in premarket trading after U.S. strikes on Cuba", "전쟁·분쟁"),
    ("US markets dip amid geopolitical tensions and Cuba military strike - Al Jazeera", "전쟁·분쟁"),
    ("Oil Prices Rise as Hormuz Tanker Attacks Revive Supply Fears", "전쟁·분쟁"),
    ("Stocks rally on ceasefire hopes", "전쟁·분쟁"),
    ("Trump tariffs hit importers", "관세·무역"),
    ("Stocks slip as trade war fears return", "관세·무역"),
    # An event word used in another sense does not make a headline war news.
    ("Streaming price war hits margins", "시장 일반"),
    ("Dockworkers strike enters second week", "시장 일반"),
    ("Rail staff to strike on Monday", "시장 일반"),
    ("Options traders eye the 7,500 strike price", "시장 일반"),
    ("Cyber attack hits hospital chain", "사이버보안"),
    ("Northrop Grumman's Sentinel missile program faces further delays", "지정학·방산"),
    ("SA analyst: U.S.-China tensions raise fresh inflation and Fed concerns", "물가·금리"),
])
def test_war_and_trade_events_have_their_own_topics(headline, topic):
    assert news.classify_topic(headline, TOPICS)[0] == topic


def test_event_topics_are_checked_against_the_index_not_a_theme():
    assert news.topic_theme("전쟁·분쟁") is None
    assert news.topic_theme("관세·무역") is None
    assert news.theme_topic("방산") == "지정학·방산"

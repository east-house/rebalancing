"""Sourced sentences for the "오늘의 이슈" cards: what happened, where and why.

News headlines alone do not say why something happened, so the writer (issue_writer.py) also reads
sources whose text may be reused on a site with advertising:

- Wikipedia's current events pages and the lead of the event articles they link to (CC BY-SA 4.0:
  credit, link and licence are shown with the text);
- Federal Reserve releases and minutes (US government work).

Headlines come from the report's own news list. BBC, CNBC, NPR and Dow Jones feeds are left out on
purpose: their terms exclude, or do not confirm, use on a commercial site.

Pages are read as they stand now, so a reconstructed report must not use this module (the caller
checks ``publication_cutoff``). No dates are converted here: the caller passes the days to read.
"""
from __future__ import annotations

import html
import logging
import re
import time
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass
from typing import Any
from urllib.parse import quote

import pandas as pd
import requests

LOGGER = logging.getLogger(__name__)

WIKI_API = "https://en.wikipedia.org/w/api.php"
WIKI_LICENSE = "CC BY-SA 4.0"
FED_FEED = "https://www.federalreserve.gov/feeds/press_monetary.xml"
USER_AGENT = "stock-strategy-market-report/0.1"
TIMEOUT_SECONDS = 20
ATTEMPTS = 2
DEFAULT_PAUSE_SECONDS = 5
MAX_PAUSE_SECONDS = 15
MAX_EVENT_ARTICLES = 4
MAX_ARTICLE_SENTENCES = 9
MAX_MINUTES_SENTENCES = 10
MAX_FED_RELEASES = 3

#: Events that reach US markets: American action, big powers, oil routes, trade rules, large firms.
MARKET_EVENT = re.compile(
    r"\bunited states\b|\bu\.s\.|\bamerican\b|\btrump\b|\bwhite house\b|\bchin(?:a|ese)\b|\btaiwan|\biran|\bhormuz\b"
    r"|\bred sea\b|\bopec\b|\boil\b|\btariff|\bsanction|\bexport control|\bfederal reserve\b|\bcentral bank\b"
    r"|\bstock (?:market|exchange)|\bbankrupt|\bacquisition\b|\bcyberattack|\bhack\b", re.I)
WIKI_SECTIONS = ("Armed conflicts and attacks", "Business and economy", "International relations",
                 "Politics and elections", "Law and crime", "Science and technology")

_ABBREVIATION = re.compile(r"\b(?:U\.S|U\.N|U\.K|[A-Z]|Jan|Feb|Mar|Apr|Aug|Sept?|Oct|Nov|Dec|Mr|Mrs|Ms|Dr|Gen|Sen|Rep|Gov"
                           r"|Inc|Corp|Co|Ltd|No|vs|St)\.$")


@dataclass(frozen=True)
class Sentence:
    """One citable sentence and the page it stands on."""
    id: str
    text: str
    title: str
    publisher: str
    url: str
    license: str = ""


@dataclass(frozen=True)
class Page:
    title: str
    publisher: str
    url: str
    sentences: tuple[str, ...]
    license: str = ""


def split_sentences(text: str) -> list[str]:
    """Sentences of plain text; an abbreviation's full stop ("U.S.", "Dec.") does not end one."""
    result: list[str] = []
    current: list[str] = []
    for word in text.split():
        current.append(word)
        if re.search(r"[.!?][\"'”’)\]]*$", word) and not _ABBREVIATION.search(word):
            result.append(" ".join(current))
            current = []
    return [*result, " ".join(current)] if current else result


def plain_wikitext(text: str) -> str:
    """Wikitext as it reads: links by their label, references, templates and source notes removed."""
    text = re.sub(r"<!--.*?-->|<ref[^>/]*/>|<ref.*?</ref>", "", text, flags=re.S)
    text = re.sub(r"\{\{[^{}]*\}\}", "", text)
    text = re.sub(r"\[https?://[^\]]*\]", "", text)
    text = re.sub(r"\[\[(?:[^|\]]*\|)?([^\]]*)\]\]", r"\1", text)
    text = re.sub(r"\(\s*\)", "", text)
    return " ".join(html.unescape(re.sub(r"'{2,}", "", text)).split())


def _wiki_url(title: str) -> str:
    return "https://en.wikipedia.org/wiki/" + quote(title.replace(" ", "_"), safe=":/_(),")


def current_events_title(day: pd.Timestamp) -> str:
    return f"Portal:Current events/{day.year} {day:%B} {day.day}"


@dataclass(frozen=True)
class Event:
    text: str
    #: Articles named on the line's parent bullets, nearest first ("2026 United States attack on Cuba").
    articles: tuple[str, ...]


def parse_current_events(wikitext: str) -> list[Event]:
    """Market-relevant event lines of a current events page with the articles they stand under."""
    section, parents, events = "", {}, []
    for line in wikitext.splitlines():
        heading = re.match(r"^(?:'''|;)\s*(.+?)\s*(?:''')?\s*$", line)
        if heading:
            section, parents = plain_wikitext(heading.group(1)), {}
            continue
        bullet = re.match(r"^(\*+)\s*(.+)$", line)
        if not bullet or section not in WIKI_SECTIONS:
            continue
        depth, body = len(bullet.group(1)), bullet.group(2)
        parents = {level: names for level, names in parents.items() if level < depth}
        text = plain_wikitext(body)
        if not text.endswith((".", "!", "\"")):  # a topic line: only links to the event's articles
            parents = {**parents, depth: tuple(re.findall(r"\[\[([^|\]#]+)", body))}
            continue
        if MARKET_EVENT.search(text):
            nearest = tuple(name for level in sorted(parents, reverse=True) for name in parents[level])
            events.append(Event(text, nearest))
    return events


def _get(url: str, params: dict[str, Any] | None = None) -> requests.Response:
    """GET with one more try when the site asks for a pause (HTTP 429 or 503)."""
    for attempt in range(ATTEMPTS):
        response = requests.get(url, params=params, headers={"User-Agent": USER_AGENT}, timeout=TIMEOUT_SECONDS)
        if response.status_code not in {429, 503} or attempt == ATTEMPTS - 1:
            break
        asked = response.headers.get("Retry-After", "")
        time.sleep(min(int(asked) if asked.isdigit() else DEFAULT_PAUSE_SECONDS, MAX_PAUSE_SECONDS))
    response.raise_for_status()
    return response


def _wiki_query(titles: Sequence[str], **params: Any) -> dict[str, dict[str, Any]]:
    """The named pages in one request (Wikipedia limits how often it may be asked), by title."""
    data = _get(WIKI_API, {"action": "query", "format": "json", "formatversion": 2, "redirects": 1,
                           "titles": "|".join(titles), **params}).json()
    return {page["title"]: page for page in data.get("query", {}).get("pages", []) if not page.get("missing")}


def _day_events(days: Sequence[pd.Timestamp]) -> dict[str, list[Event]]:
    titles = [current_events_title(day) for day in sorted(days, reverse=True)]
    pages = _wiki_query(titles, prop="revisions", rvprop="content", rvslots="main")
    texts = {title: pages[title]["revisions"][0]["slots"]["main"]["content"] for title in titles
             if pages.get(title, {}).get("revisions")}
    return {title: parse_current_events(text) for title, text in texts.items()}


def event_articles(events: Iterable[Event], year: int) -> list[str]:
    """Articles about one event of this year; a general one ("Gaza war") would not explain the day."""
    names = dict.fromkeys(name for event in events for name in event.articles[:1] if str(year) in name)
    return list(names)[:MAX_EVENT_ARTICLES]


def wikipedia_pages(days: Sequence[pd.Timestamp]) -> list[Page]:
    """The event lines of the given days, newest first, then the lead of the articles on them."""
    by_day = _day_events(days)
    pages = [Page(title, "Wikipedia", _wiki_url(title), tuple(event.text for event in events), WIKI_LICENSE)
             for title, events in by_day.items() if events]
    names = event_articles((event for events in by_day.values() for event in events), max(days).year)
    if not names:
        return pages
    try:
        leads = _wiki_query(names, prop="extracts", exintro=1, explaintext=1, exlimit=len(names))
    except (requests.RequestException, ValueError, KeyError, AttributeError) as error:
        LOGGER.warning("Wikipedia event articles failed: %s", type(error).__name__)
        return pages
    return [*pages, *(Page(title, "Wikipedia", _wiki_url(title), tuple(sentences), WIKI_LICENSE)
                      for title, page in leads.items()
                      if (sentences := split_sentences(page.get("extract") or "")[:MAX_ARTICLE_SENTENCES]))]


def minutes_sentences(document: str) -> list[str]:
    """The sentences of FOMC minutes on inflation and the policy outlook. The decision itself was
    announced three weeks before the minutes, so it is not the news of the day."""
    paragraphs = [" ".join(html.unescape(re.sub(r"<[^>]+>", " ", body)).split())
                  for body in re.findall(r"<p[^>]*>(.*?)</p>", document, flags=re.S)]
    wanted = re.compile(r"further (?:increases|decreases|firming|easing|reductions)|(?:increases|reductions) in the target range"
                        r"|inflation (?:remained|had)|outlook for monetary policy", re.I)
    found = [sentence for text in paragraphs if re.search(r"\bparticipants\b", text, re.I)
             for sentence in split_sentences(text) if wanted.search(sentence)]
    return found[:MAX_MINUTES_SENTENCES]


def _release_page(title: str, link: str) -> Page:
    document = _get(link).text
    minutes = re.search(r'href="(/monetarypolicy/fomcminutes\d+\.htm)"', document)
    if minutes:
        url = "https://www.federalreserve.gov" + minutes.group(1)
        return Page(title, "Federal Reserve", url, tuple(minutes_sentences(_get(url).text)))
    body = " ".join(re.findall(r"<p[^>]*>(.*?)</p>", document, flags=re.S))
    sentences = [text for text in split_sentences(html.unescape(re.sub(r"<[^>]+>", " ", body)))
                 if re.search(r"committee|federal funds|inflation", text, re.I)]
    return Page(title, "Federal Reserve", link, tuple(sentences[:MAX_MINUTES_SENTENCES]))


def federal_reserve_pages(start: pd.Timestamp) -> list[Page]:
    """Monetary policy releases published at or after ``start`` (naive UTC, as the news list uses)."""
    recent = []
    for item in re.findall(r"<item>(.*?)</item>", _get(FED_FEED).text, flags=re.S):
        fields = {name: re.sub(r"<!\[CDATA\[|\]\]>", "", value).strip()
                  for name, value in re.findall(r"<(title|link|pubDate)>(.*?)</\1>", item, flags=re.S)}
        published = pd.to_datetime(fields.get("pubDate"), utc=True, errors="coerce")
        if not pd.isna(published) and published.tz_localize(None) >= start and fields.get("link"):
            recent.append((html.unescape(fields.get("title", "")), fields["link"]))
    pages = []
    for title, link in recent[:MAX_FED_RELEASES]:
        try:
            pages.append(_release_page(title, link))
        except requests.RequestException as error:
            LOGGER.warning("Federal Reserve release failed: %s", type(error).__name__)
    return pages


def headline_pages(news: Iterable[dict[str, Any]]) -> list[Page]:
    """The report's own news list: each headline is one sentence."""
    pages = []
    for row in news:
        title, source, url = ("" if pd.isna(row.get(key)) else str(row[key]) for key in ("title", "source", "url"))
        title = re.sub(r"\s+-\s+[^-]+$", "", title).strip()
        if title:
            pages.append(Page(title, source, url, (title,)))
    return pages


def number_sentences(pages: Sequence[Page]) -> list[Sentence]:
    return [Sentence(f"{number}.{index}", text, page.title, page.publisher, page.url, page.license)
            for number, page in enumerate(pages, start=1)
            for index, text in enumerate(page.sentences, start=1)]


def collect_sentences(news: Iterable[dict[str, Any]], days: Sequence[pd.Timestamp],
                      start: pd.Timestamp) -> tuple[list[Sentence], list[str]]:
    """Every citable sentence and the sources that failed; a failed source only makes the list shorter."""
    pages: list[Page] = []
    failures: list[str] = []
    readers: tuple[tuple[str, Callable[[], list[Page]]], ...] = (
        ("Wikipedia", lambda: wikipedia_pages(days)),
        ("Federal Reserve", lambda: federal_reserve_pages(start)),
    )
    for name, read in readers:
        try:
            pages.extend(read())
        except (requests.RequestException, ValueError, KeyError, AttributeError, TypeError) as error:
            LOGGER.warning("Issue source %s failed: %s", name, type(error).__name__)
            failures.append(f"{name}: {type(error).__name__}")
    pages.extend(headline_pages(news))
    return number_sentences(pages), failures

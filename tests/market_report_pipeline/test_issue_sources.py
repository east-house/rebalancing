import pandas as pd
import pytest
import requests

from market_report_pipeline import issue_sources as sources

DAY = """'''Armed conflicts and attacks'''
*[[Operation Southern Spear]]
**[[2026 United States attack on Cuba]]
***The [[United States]] launches an attack on [[Havana Harbor]] in Havana, Cuba. [https://example.com (CNN)]
*[[Gaza war]]
**Iran warns ships in the [[Strait of Hormuz]]. [https://example.com (Reuters)]
'''Disasters and accidents'''
*A bus crashes in the United States. [https://example.com (AP)]
"""


class Reply:
    def __init__(self, payload=None, text="", status=200, headers=None):
        self.payload, self.text, self.status_code, self.headers = payload, text, status, headers or {}

    def json(self):
        return self.payload

    def raise_for_status(self):
        if self.status_code >= 400:
            raise requests.HTTPError(str(self.status_code))


def test_abbreviations_do_not_end_a_sentence():
    text = "The U.S. raised rates on Dec. 9 again. Inflation stayed high."
    assert sources.split_sentences(text) == ["The U.S. raised rates on Dec. 9 again.", "Inflation stayed high."]


def test_event_lines_keep_their_article_and_drop_links_and_other_sections():
    events = sources.parse_current_events(DAY)
    assert [event.text for event in events] == [
        "The United States launches an attack on Havana Harbor in Havana, Cuba.",
        "Iran warns ships in the Strait of Hormuz.",
    ]
    assert events[0].articles[0] == "2026 United States attack on Cuba"
    # "Gaza war" is no single event of the year, so its article is not read.
    assert sources.event_articles(events, 2026) == ["2026 United States attack on Cuba"]


def test_a_note_in_brackets_around_its_link_leaves_no_trace():
    assert sources.plain_wikitext("Oil rises. ([https://example.com Reuters])") == "Oil rises."


def test_missing_news_cells_are_not_text():
    pages = sources.headline_pages([{"title": float("nan"), "source": "x"}, {"title": "Oil falls", "source": float("nan"), "url": None}])
    assert [(page.title, page.publisher, page.url) for page in pages] == [("Oil falls", "", "")]


def test_wikipedia_is_asked_twice_and_carries_the_licence(monkeypatch):
    title = "Portal:Current events/2026 December 28"
    replies = iter([
        Reply({"query": {"pages": [{"title": title, "revisions": [{"slots": {"main": {"content": DAY}}}]}]}}),
        Reply({"query": {"pages": [{"title": "2026 United States attack on Cuba", "extract": "On December 28, the U.S. attacked. It said why."}]}}),
    ])
    monkeypatch.setattr(sources.requests, "get", lambda *args, **kwargs: next(replies))
    pages = sources.wikipedia_pages([pd.Timestamp("2026-12-28")])
    assert [page.title for page in pages] == [title, "2026 United States attack on Cuba"]
    assert pages[1].sentences == ("On December 28, the U.S. attacked.", "It said why.")
    assert {page.license for page in pages} == {"CC BY-SA 4.0"}


def test_a_busy_site_is_asked_again_after_the_pause_it_names(monkeypatch):
    replies = iter([Reply(status=429, headers={"Retry-After": "3"}), Reply(text="ok")])
    pauses = []
    monkeypatch.setattr(sources.requests, "get", lambda *args, **kwargs: next(replies))
    monkeypatch.setattr(sources.time, "sleep", pauses.append)
    assert sources._get("https://example.com").text == "ok"
    assert pauses == [3]


def test_minutes_give_the_outlook_not_the_old_decision():
    document = ("<p>All participants supported raising the target range to 4 percent.</p>"
                "<p>Almost all participants judged that further increases would be appropriate. They met in Washington.</p>")
    assert sources.minutes_sentences(document) == ["Almost all participants judged that further increases would be appropriate."]


def test_a_failed_source_leaves_the_headlines(monkeypatch):
    def refuse(*args, **kwargs):
        raise requests.ConnectionError("down")
    monkeypatch.setattr(sources.requests, "get", refuse)
    news = [{"title": "Oil falls - Reuters", "source": "Reuters", "url": "https://example.com/1"}]
    found, failures = sources.collect_sentences(news, [pd.Timestamp("2026-12-28")], pd.Timestamp("2026-12-26"))
    assert [(item.id, item.text, item.publisher) for item in found] == [("1.1", "Oil falls", "Reuters")]
    assert failures == ["Wikipedia: ConnectionError", "Federal Reserve: ConnectionError"]


@pytest.mark.parametrize("published, count", [("Wed, 30 Dec 2026 19:00:00 GMT", 1), ("Wed, 09 Dec 2026 19:00:00 GMT", 0)])
def test_only_releases_inside_the_news_window_are_read(monkeypatch, published, count):
    feed = f"<item><title>Statement</title><link>https://example.com/s</link><pubDate>{published}</pubDate></item>"
    monkeypatch.setattr(sources, "_get", lambda url, params=None: Reply(
        text=feed if url == sources.FED_FEED else "<p>The Committee raised rates.</p><p>Media contact.</p>"))
    pages = sources.federal_reserve_pages(pd.Timestamp("2026-12-27"))
    assert len(pages) == count
    assert all("The Committee raised rates." in page.sentences for page in pages)

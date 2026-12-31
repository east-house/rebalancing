import pandas as pd

from market_report_pipeline import issue_briefs
from market_report_pipeline.issue_sources import Sentence

NEWS = pd.DataFrame([{"title": "Oil falls - Reuters", "source": "Reuters", "url": "https://example.com/1"}])
DATES = {"as_of": pd.Timestamp("2026-12-31"), "market_date": pd.Timestamp("2026-12-30"), "lookback_days": 3, "drafts_issue": 1}
OIL = Sentence("1.1", "Oil falls", "Oil falls", "Reuters", "https://example.com/1")
STORY = {"topic": "원유", "headline": "국제유가 하락세", "what": "국제유가가 하락했다.", "evidence": {"what": ["Oil falls"]}}


def build(monkeypatch, stories, collect, reconstructed=False):
    monkeypatch.setattr(issue_briefs, "read_drafts", lambda as_of, issue: stories)
    monkeypatch.setattr(issue_briefs, "collect_sentences", collect)
    return issue_briefs.build_issue_briefs(NEWS, **DATES, reconstructed=reconstructed)


def test_drafts_are_tested_against_the_reports_own_sentences(monkeypatch):
    seen = {}

    def collect(news, days, start):
        seen.update(titles=[row["title"] for row in news], days=[f"{day:%m-%d}" for day in days], start=f"{start:%m-%d}")
        return [OIL], ["Wikipedia: HTTPError"]
    briefs, audit = build(monkeypatch, [STORY], collect)
    assert seen == {"titles": ["Oil falls - Reuters"], "days": ["12-28", "12-29", "12-30", "12-31"], "start": "12-27"}
    assert briefs[0]["headline"] == "국제유가 하락세"
    assert audit == {"drafted": 1, "written": 1, "problems": [], "failures": ["Wikipedia: HTTPError"]}


def test_a_reconstruction_or_a_missing_draft_reads_no_source(monkeypatch):
    broken = lambda *args: 1 / 0  # noqa: E731
    assert build(monkeypatch, [STORY], broken, reconstructed=True)[1]["skipped"] == "reconstructed report"
    assert build(monkeypatch, None, broken)[1]["skipped"] == "no draft for this report date"


def test_no_error_of_any_kind_stops_the_report(monkeypatch):
    briefs, audit = build(monkeypatch, [STORY], lambda *args: 1 / 0)
    assert briefs == [] and audit["failures"] == ["ZeroDivisionError"]

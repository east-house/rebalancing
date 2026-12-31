import pandas as pd

from market_report_pipeline import issue_briefs
from market_report_pipeline.issue_writer import WriterError

NEWS = pd.DataFrame([{"title": "Oil falls - Reuters", "source": "Reuters", "url": "https://example.com/1"}])
DATES = {"as_of": pd.Timestamp("2026-12-31"), "market_date": pd.Timestamp("2026-12-30"), "lookback_days": 3}


def test_reads_the_days_around_the_market_date(monkeypatch):
    seen = {}

    def collect(news, days, start):
        seen.update(days=[f"{day:%m-%d}" for day in days], start=f"{start:%m-%d}")
        return [], ["Wikipedia: HTTPError"]
    monkeypatch.setattr(issue_briefs, "collect_sentences", collect)
    briefs, audit = issue_briefs.build_issue_briefs(NEWS, **DATES, reconstructed=False, chat=lambda system, user: {"stories": []})
    assert seen == {"days": ["12-28", "12-29", "12-30", "12-31"], "start": "12-27"}
    assert briefs == []
    assert audit["failures"] == ["Wikipedia: HTTPError"]


def test_a_reconstruction_or_a_missing_token_reads_nothing(monkeypatch):
    monkeypatch.setattr(issue_briefs, "collect_sentences", lambda *args: 1 / 0)
    assert issue_briefs.build_issue_briefs(NEWS, **DATES, reconstructed=True, chat=lambda s, u: {})[1]["skipped"] == "reconstructed report"
    assert "CLOUDFLARE_AI_TOKEN" in issue_briefs.build_issue_briefs(NEWS, **DATES, reconstructed=False)[1]["skipped"]


def test_a_writer_error_leaves_the_report_without_briefs(monkeypatch):
    def refuse(system, user):
        raise WriterError("HTTP 429")
    monkeypatch.setattr(issue_briefs, "collect_sentences", lambda *args: ([], []))
    briefs, audit = issue_briefs.build_issue_briefs(NEWS, **DATES, reconstructed=False, chat=refuse)
    assert briefs == [] and audit["failures"] == ["writer: HTTP 429"]


def test_no_error_of_any_kind_stops_the_report(monkeypatch):
    monkeypatch.setattr(issue_briefs, "collect_sentences", lambda *args: 1 / 0)
    briefs, audit = issue_briefs.build_issue_briefs(NEWS, **DATES, reconstructed=False, chat=lambda s, u: {})
    assert briefs == [] and audit["failures"] == ["ZeroDivisionError"]

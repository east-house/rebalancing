from datetime import datetime, timezone
import copy
import pytest
from market_report_pipeline import portfolio_evening as evening, report_time, daily_reports
from market_report_pipeline.report_store import ReportStore
from test_report_integrity import FakeS3


def test_nineteen_boundary_and_other_schedules_are_preserved():
    before = datetime(2026, 9, 14, 9, 59, tzinfo=timezone.utc)
    at = datetime(2026, 9, 14, 10, 0, tzinfo=timezone.utc)
    assert report_time.due_dates("portfolio", "2026-09-14", set(), before) == []
    assert report_time.due_dates("portfolio", "2026-09-14", set(), at) == ["2026-09-14"]
    assert report_time.scheduled_for("2026-09-14").isoformat() == "2026-09-13T22:30:00+00:00"
    assert report_time.scheduled_for("2026-09-14", "trading").isoformat() == "2026-09-14T10:13:00+00:00"
    assert report_time.due_dates("portfolio", "2026-09-18", set(), datetime(2026, 9, 20, 12, tzinfo=timezone.utc)) == ["2026-09-18"]


def test_archive_is_preserved_in_an_independent_release():
    client = FakeS3()
    morning = ReportStore(client, "b", "morning")
    old = {"report_date_kst": "2026-09-11", "signal_market_date": "2026-09-10"}
    morning.stage("portfolio-reports/2026-09-11.json", old)
    morning.stage("portfolio-reports/index.json", {"reports": [{"reportDate": "2026-09-11"}]})
    morning.commit()
    original = copy.deepcopy(morning.manifest)
    portfolio = ReportStore(client, "b", "portfolio")
    evening.initialize_archive(portfolio, morning)
    assert portfolio.load("portfolio-reports/latest.json") == old
    assert portfolio.manifest["jobs"] == {}
    assert morning.manifest == original
    assert portfolio.pointer != morning.pointer


def test_evening_publication_records_cutoff_execution_and_success(monkeypatch):
    now = datetime(2026, 9, 14, 10, 15, tzinfo=timezone.utc)
    monkeypatch.setattr(report_time, "utc_now", lambda: now)
    portfolio = ReportStore(FakeS3(), "b", "portfolio")
    payload = {"report_date_kst": "2026-09-14", "signal_market_date": "2026-09-11", "proposed_execution_date": "2026-09-14", "generated_at": now.isoformat()}
    evening.publish_portfolio(portfolio, "2026-09-14", payload)
    saved = portfolio.load("portfolio-reports/latest.json")
    assert saved["report_time_kst"] == "19:00"
    assert saved["context"]["dataCutoffAt"] == "2026-09-11T20:00:00+00:00"
    assert saved["context"]["executionCloseAt"] == "2026-09-14T20:00:00+00:00"
    assert portfolio.manifest["jobs"]["2026-09-14"]["status"] == "published"
    with pytest.raises(ValueError, match="immutable"):
        evening.publish_portfolio(portfolio, "2026-09-14", payload)


def test_early_or_future_data_is_not_published(monkeypatch):
    portfolio = ReportStore(FakeS3(), "b", "portfolio")
    payload = {"report_date_kst": "2026-09-14", "signal_market_date": "2026-09-14", "proposed_execution_date": "2026-09-14"}
    monkeypatch.setattr(report_time, "utc_now", lambda: datetime(2026, 9, 14, 9, 59, tzinfo=timezone.utc))
    with pytest.raises(ValueError, match="not due"):
        evening.publish_portfolio(portfolio, "2026-09-14", payload)
    monkeypatch.setattr(report_time, "utc_now", lambda: datetime(2026, 9, 14, 10, 1, tzinfo=timezone.utc))
    with pytest.raises(ValueError, match="cutoff"):
        evening.publish_portfolio(portfolio, "2026-09-14", payload)
    assert portfolio.manifest["objects"] == {}


def test_morning_no_longer_publishes_portfolio_after_effective_date(tmp_path, monkeypatch):
    from market_report_pipeline import publish_market_report_web as web
    monkeypatch.setattr(daily_reports, "utc_now", lambda: datetime(2026, 9, 14, 0, tzinfo=timezone.utc))
    bundle = {"displayDate": "2026-09-14", "marketDate": "2026-09-11", "generatedAt": "2026-09-14T00:00:00Z", "summary": {"state": {}, "topSector": {}, "topTheme": {}}}
    monkeypatch.setattr(web, "build_web_bundle", lambda _: copy.deepcopy(bundle))
    (tmp_path / "MARKET_REPORT.html").write_text("report")
    (tmp_path / "market_dashboard.png").write_bytes(b"png")
    store = ReportStore(FakeS3(), "b", "morning")
    daily_reports.publish_morning(store, "2026-09-14", tmp_path)
    assert store.load("market-reports/2026-09-14.json") is not None
    assert store.load("portfolio-reports/2026-09-14.json") is None


def _utc(*parts):
    return datetime(*parts, tzinfo=timezone.utc)


def test_reports_from_2026_12_29_are_due_at_seven_kst():
    # 2026-12-30 07:00 KST = 2026-12-29 22:00 UTC.
    assert report_time.due_dates("portfolio", "2026-12-30", set(), _utc(2026, 12, 29, 21, 59)) == []
    assert report_time.due_dates("portfolio", "2026-12-30", set(), _utc(2026, 12, 29, 22, 0)) == ["2026-12-30"]
    # The last report under the old schedule keeps 19:00.
    assert report_time.scheduled_for("2026-12-28", "portfolio") == _utc(2026, 12, 28, 10, 0)
    assert report_time.scheduled_for("2026-12-29", "portfolio") == _utc(2026, 12, 28, 22, 0)
    # The market report's own time is untouched.
    assert report_time.scheduled_for("2026-12-30") == _utc(2026, 12, 29, 22, 30)


@pytest.mark.parametrize("day, session", [
    ("2026-12-30", "2026-12-29"),  # ordinary weekday, US standard time
    ("2027-01-04", "2026-12-31"),  # Monday after New Year's Day, when the US market was closed
    ("2027-01-01", "2026-12-31"),  # New Year's Day report
    ("2027-03-15", "2027-03-12"),  # first Monday of US daylight time
    ("2027-07-06", "2027-07-02"),  # after the observed Independence Day (Monday 2027-07-05)
    ("2027-11-29", "2027-11-26"),  # after the early close on the day after Thanksgiving
])
def test_the_us_close_is_past_at_seven_kst(day, session):
    context = report_time.report_context(day, "portfolio")
    assert context["marketSessionDate"] == session
    assert datetime.fromisoformat(context["dataCutoffAt"]) <= report_time.scheduled_for(day, "portfolio")
    assert str(report_time.next_execution_date(day)) > session


def test_a_missed_day_is_caught_up_by_a_later_run():
    published = {"2026-12-29"}
    assert report_time.due_dates("portfolio", "2026-12-29", published, _utc(2026, 12, 31, 1, 0)) == ["2026-12-30", "2026-12-31"]


def test_waiting_account_days_get_their_missing_closes_again(monkeypatch, tmp_path):
    from market_report_pipeline import portfolio_strategy_inputs as inputs
    monkeypatch.chdir(tmp_path)
    store = ReportStore(FakeS3(), "b", "portfolio")
    days = ["2026-12-28", "2026-12-29", "2026-12-30"]
    store.stage("portfolio-reports/index.json", {"reports": [{"reportDate": day, "marketDate": day} for day in days]})
    store.stage("portfolio-reports/c1-account.json", {"days": [{"reportDate": "2026-12-28"}]})
    for folder in ("core-quotes", "cash-quotes", "strategy-inputs"):
        store.stage(f"portfolio-reports/{folder}/2026-12-30.json", {"report_date_kst": "2026-12-30"})
    store.commit()
    asked = []
    monkeypatch.setattr(inputs, "backfill", lambda store, output, days: asked.append(days) or {"requested": days})
    # 12-28 is already in the account and 12-30 has everything: only 12-29 is retried.
    assert evening.fill_waiting_inputs(store) == {"requested": ["2026-12-29"]}
    assert asked == [["2026-12-29"]]

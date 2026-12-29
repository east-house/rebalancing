import json

import pandas as pd
import pytest
import requests

from market_report_pipeline import earnings_estimates as estimates

TODAY = pd.Timestamp("2027-01-08")
WEEK = pd.bdate_range("2027-01-11", periods=5)


def filings(*rows):
    """rows: (form, items, report date)"""
    return {"filings": {"recent": {"form": [row[0] for row in rows], "items": [row[1] for row in rows],
                                   "reportDate": [row[2] for row in rows], "filingDate": [row[2] or "2026-02-01" for row in rows]}}}


@pytest.fixture(autouse=True)
def no_waiting(monkeypatch):
    monkeypatch.setattr(estimates.time, "sleep", lambda _seconds: None)


def test_reads_only_results_filings():
    payload = filings(("8-K", "2.02,9.01", "2026-10-13"), ("8-K", "5.02", "2026-09-01"), ("10-Q", "", "2026-09-30"), ("8-K", "2.02", ""))
    assert estimates.results_dates(payload) == ["2026-02-01", "2026-10-13"]


def test_estimates_the_same_weekday_52_weeks_later():
    assert estimates.estimate_date(["2026-01-14", "2026-04-14", "2026-10-13"], WEEK) == pd.Timestamp("2027-01-13")
    assert estimates.estimate_date(["2026-01-28"], WEEK) is None


def test_skips_a_quarter_already_reported_and_preliminary_figures():
    assert estimates.estimate_date(["2026-01-14", "2027-01-07"], WEEK) is None
    # Figures given at a January conference, followed by the report itself in February.
    assert estimates.estimate_date(["2026-01-12", "2026-02-05"], WEEK) is None


def test_reads_each_company_once_a_week_and_keeps_known_dates_on_failure(monkeypatch, tmp_path):
    calls = []

    def get(url):
        calls.append(url)
        if url.endswith("CIK0000000002.json"):
            raise requests.ConnectionError("down")
        return filings(("8-K", "2.02", "2026-01-14"))

    monkeypatch.setattr(estimates, "_get", get)
    cache = tmp_path / "cache.json"
    cache.write_text(json.dumps({"B": {"dates": ["2026-01-13"], "checked": "2026-12-01"}}), encoding="utf-8")
    ciks = {"A": "0000000001", "B": "0000000002"}

    rows, audit = estimates.estimate_earnings(ciks, TODAY, WEEK, cache)
    assert {row["symbol"]: f"{row['report_date']:%Y-%m-%d}" for row in rows} == {"A": "2027-01-13", "B": "2027-01-12"}
    assert audit["ok"] is True and audit["estimated"] is True and len(calls) == 2

    calls.clear()
    estimates.estimate_earnings(ciks, TODAY + pd.Timedelta(days=3), WEEK, cache)
    assert [url[-15:] for url in calls] == ["0000000002.json"]


def test_a_blocked_provider_is_reported_not_raised(monkeypatch, tmp_path):
    def get(_url):
        raise requests.HTTPError("403")

    monkeypatch.setattr(estimates, "_get", get)
    rows, audit = estimates.estimate_earnings({"A": "1"}, TODAY, WEEK, tmp_path / "cache.json")
    assert rows == [] and audit["ok"] is False and audit["unread"] == ["A"]

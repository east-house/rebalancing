"""Official release calendars across a year end (BLS fallback lists and BEA schedule pages)."""
from __future__ import annotations

from types import SimpleNamespace

import pandas as pd
import pytest
import yaml

from market_report_pipeline import us_market_report as report
from market_report_pipeline.support import PROJECT_ROOT

CONFIG = yaml.safe_load((PROJECT_ROOT / "config/market-report.yaml").read_text(encoding="utf-8"))
NEXT_YEAR = """<table><thead><tr><th>Year 2027</th><th></th><th>Release</th><th></th></tr></thead><tbody>
<tr><td><div>January 7</div> <small>8:30 AM</small></td><td>News</td>
<td>U.S. International Trade in Goods and Services, November 2026</td><td></td></tr></tbody></table>"""


class Page:
    def __init__(self, text: str) -> None:
        self.text = text

    def raise_for_status(self) -> None:
        return None


def settings(day: str) -> SimpleNamespace:
    return SimpleNamespace(as_of=pd.Timestamp(day))


def blocked(*_args: object, **_kwargs: object) -> Page:
    raise report.requests.HTTPError("403 Client Error")


def test_bls_fallback_reaches_into_january(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(report.requests, "get", blocked)
    frame, audit = report.collect_bls_calendar(settings("2026-12-28"), CONFIG)
    _, upcoming = report.build_economic_events([frame], pd.DataFrame(columns=["indicator"]), pd.Timestamp("2026-12-29"))
    assert audit["fallback_used"] is True
    assert upcoming["event_time"].astype(str).tolist() == ["2027-01-05 10:00:00", "2027-01-08 08:30:00"]
    assert upcoming["url"].unique().tolist() == ["https://www.bls.gov/schedule/2027/home.htm"]


def test_bls_2027_list_is_complete_and_on_weekdays() -> None:
    times = pd.to_datetime([row[0] for row in CONFIG["macro"]["bls_fallback_2027"]])
    names = pd.Series([row[1].split(" for ")[0] for row in CONFIG["macro"]["bls_fallback_2027"]]).value_counts()
    assert len(times) == 72 and set(times.year) == {2027} and max(times.dayofweek) <= 4
    assert names["Employment Situation"] == names["Consumer Price Index"] == names["Producer Price Index"] == 12


def test_bea_uses_the_year_named_by_the_table(monkeypatch: pytest.MonkeyPatch) -> None:
    pages = {CONFIG["macro"]["bea_schedule_url"]: "<p>See the 2027 schedule</p>", CONFIG["macro"]["bea_next_year_url"]: NEXT_YEAR}
    monkeypatch.setattr(report.requests, "get", lambda url, **_kwargs: Page(pages[url]))
    frame, audit = report.collect_bea_calendar(settings("2026-12-28"), CONFIG)
    assert audit["error"] is None
    assert frame["event_time"].tolist() == [pd.Timestamp("2027-01-07 08:30")]
    assert frame["event"].tolist() == ["U.S. International Trade in Goods and Services, November 2026"]


@pytest.mark.parametrize(("day", "failed"), [("2027-03-01", False), ("2026-12-28", True)])
def test_bea_next_year_page_counts_only_when_january_is_in_view(monkeypatch: pytest.MonkeyPatch, day: str, failed: bool) -> None:
    def current_only(url: str, **_kwargs: object) -> Page:
        return Page("<p>No releases</p>") if url == CONFIG["macro"]["bea_schedule_url"] else blocked()

    monkeypatch.setattr(report.requests, "get", current_only)
    _, audit = report.collect_bea_calendar(settings(day), CONFIG)
    assert bool(audit["error"]) is failed


def test_bea_reports_an_unreachable_page(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(report.requests, "get", blocked)
    frame, audit = report.collect_bea_calendar(settings("2027-03-01"), CONFIG)
    assert frame.empty and "403" in audit["error"]

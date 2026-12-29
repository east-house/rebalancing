from __future__ import annotations

import pandas as pd
import pytest
import requests

from market_report_pipeline import same_day_inputs
from market_report_pipeline.us_market_html_report import build_transmission_signals
from market_report_pipeline.us_market_report import build_macro_dashboard

# Treasury daily par yield curve, 2026-11 (newest first, as published).
TREASURY_CSV = (
    'Date,"1 Mo","2 Yr","10 Yr","30 Yr"\n'
    "11/27/2026,4.27,4.69,4.94,5.33\n"
    "11/25/2026,4.27,4.61,4.85,5.24\n"
    "11/24/2026,4.21,4.63,4.91,5.30\n"
)


class Response:
    def __init__(self, text: str = "", payload: dict | None = None, status: int = 200) -> None:
        self.text = text
        self._payload = payload
        self.status_code = status

    def raise_for_status(self) -> None:
        if self.status_code >= 400:
            raise requests.HTTPError(f"HTTP {self.status_code}")

    def json(self) -> dict:
        return self._payload or {}


def test_treasury_yields_reach_the_market_date(monkeypatch: pytest.MonkeyPatch) -> None:
    requested: list[str] = []

    def fake_get(url: str, *args: object, **kwargs: object) -> Response:
        requested.append(url)
        return Response(TREASURY_CSV)

    monkeypatch.setattr(same_day_inputs.requests, "get", fake_get)

    frame, audit = same_day_inputs.collect_treasury_yields(pd.Timestamp("2026-11-27"))

    # Treasury's yearly archive file (the old daily-treasury-rates.csv address returns 404).
    assert requested == [
        "https://home.treasury.gov/resource-center/data-chart-center/interest-rates/"
        "daily-treasury-rate-archives/par-yield-curve-rates-2026.csv"
    ]
    assert list(frame["date"].dt.strftime("%Y-%m-%d")) == ["2026-11-24", "2026-11-25", "2026-11-27"]
    assert frame.iloc[-1][["DGS10", "DGS2"]].tolist() == [4.94, 4.69]
    assert audit["matches_market_date"] is True


def test_treasury_failure_keeps_fred_and_says_so(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(same_day_inputs.requests, "get", lambda *args, **kwargs: Response(status=503))

    frame, audit = same_day_inputs.collect_treasury_yields(pd.Timestamp("2026-11-27"))
    fred = pd.DataFrame({"date": pd.to_datetime(["2026-11-25"]), "DGS10": [4.85]})

    assert frame.empty and audit["ok"] is False
    assert same_day_inputs.overlay_treasury_yields(fred, frame).equals(fred)


def test_same_day_yields_replace_the_lagging_fred_values() -> None:
    # FRED had published through 11/25 when the 11/27 report ran.
    fred = pd.DataFrame(
        {
            "date": pd.to_datetime(["2026-11-24", "2026-11-25", "2026-11-01"]),
            "DGS10": [4.91, 4.85, None],
            "DGS2": [4.63, 4.61, None],
            "CPIAUCSL": [None, None, 330.0],
        }
    )
    treasury = same_day_inputs._parse_treasury_csv(TREASURY_CSV)

    merged = same_day_inputs.overlay_treasury_yields(fred, treasury)
    macro = build_macro_dashboard(merged, pd.Timestamp("2026-11-27"))
    ten = macro.loc[macro["series"].eq("DGS10")].iloc[0]

    assert pd.Timestamp(ten["observation_date"]) == pd.Timestamp("2026-11-27")
    assert ten["value"] == pytest.approx(4.94)
    assert ten["change"] == pytest.approx(0.09)  # 11/25 → 11/27, the move the stale value hid
    assert merged.loc[merged["date"].eq(pd.Timestamp("2026-11-01")), "CPIAUCSL"].iloc[0] == 330.0


def _transmission_inputs(observation_date: str) -> tuple:
    macro = pd.DataFrame(
        [{"series": "DGS10", "value": 4.94, "change": 0.09, "observation_date": pd.Timestamp(observation_date)}]
    )
    risks = pd.DataFrame([{"name": "WTI Crude Oil", "return_1d": -0.007}])
    sectors = pd.DataFrame(
        [
            {"sector": "Information Technology", "relative_1d": 0.006},
            {"sector": "Real Estate", "relative_1d": 0.004},
            {"sector": "Energy", "relative_1d": -0.003},
        ]
    )
    indices = pd.DataFrame([{"name": "S&P 500", "return_1d": 0.016}, {"name": "Russell 2000", "return_1d": 0.017}])
    state = {"vix": 23.8, "breadth_above_ma50": 0.633}
    return macro, risks, sectors, indices, state


def test_rate_reaction_is_judged_only_on_the_same_session() -> None:
    same = build_transmission_signals(*_transmission_inputs("2026-11-27"), pd.Timestamp("2026-11-27"))
    stale = build_transmission_signals(*_transmission_inputs("2026-11-25"), pd.Timestamp("2026-11-27"))

    same_rate = same.loc[same["driver"].eq("장기금리")].iloc[0]
    stale_rate = stale.loc[stale["driver"].eq("장기금리")].iloc[0]
    # Yields rose 9bp while IT/real estate outperformed: opposite of the usual pattern.
    assert same_rate["confirmation"] == "반대 반응"
    assert same_rate["change"] == "미 10년물 1일 변화 0.09%p"
    assert stale_rate["confirmation"] == "시점 불일치"
    assert stale_rate["change"].endswith("(2026-11-25 관측)")


def test_earnings_calendar_keeps_covered_symbols_largest_first(monkeypatch: pytest.MonkeyPatch) -> None:
    rows = {
        "2026-11-30": [{"symbol": "ZZZZ", "name": "Not covered", "time": "time-after-hours", "marketCap": "$1,000,000,000"}],
        "2026-12-01": [
            {"symbol": "OKTA", "name": "Okta, Inc.", "time": "time-after-hours", "marketCap": "$35,273,617,000", "epsForecast": "$0.80"},
            {"symbol": "MRVL", "name": "Marvell Technology, Inc.", "time": "time-after-hours", "marketCap": "$114,812,518,000", "epsForecast": "$0.79"},
        ],
        "2026-12-02": [{"symbol": "CRWD", "name": "CrowdStrike", "time": "time-pre-market", "marketCap": "N/A"}],
    }

    def fake_get(url: str, params: dict, **kwargs: object) -> Response:
        day = params["date"]
        if day == "2026-12-03":
            return Response(status=500)
        return Response(payload={"data": {"rows": rows.get(day, [])}})

    monkeypatch.setattr(same_day_inputs.requests, "get", fake_get)
    monkeypatch.setattr(same_day_inputs.time, "sleep", lambda _seconds: None)

    frame, audit = same_day_inputs.collect_earnings_calendar(pd.Timestamp("2026-11-27"), ["MRVL", "OKTA", "CRWD", "COST"])

    assert audit["days"] == ["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"]
    assert frame["symbol"].tolist() == ["MRVL", "OKTA", "CRWD"]
    assert frame["timing"].tolist() == ["장 마감 후", "장 마감 후", "장 시작 전"]
    assert audit["failures"] and audit["ok"] is True


def test_earnings_calendar_retries_a_timeout_within_a_shared_budget(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[str] = []

    def flaky(url: str, params: dict, **kwargs: object) -> Response:
        calls.append(params["date"])
        if len(calls) == 1:
            raise same_day_inputs.requests.Timeout("read timed out")
        return Response(payload={"data": {"rows": []}})

    monkeypatch.setattr(same_day_inputs.time, "sleep", lambda _seconds: None)
    monkeypatch.setattr(same_day_inputs.requests, "get", flaky)
    _, audit = same_day_inputs.collect_earnings_calendar(pd.Timestamp("2026-11-27"), ["MRVL"])
    assert audit["failures"] == [] and len(calls) == 6

    def down(url: str, params: dict, **kwargs: object) -> Response:
        calls.append(params["date"])
        raise same_day_inputs.requests.Timeout("read timed out")

    calls.clear()
    monkeypatch.setattr(same_day_inputs.requests, "get", down)
    _, audit = same_day_inputs.collect_earnings_calendar(pd.Timestamp("2026-11-27"), ["MRVL"])
    # Not answering for the first day: the rest is not asked, and the estimates take over.
    assert audit["ok"] is False and len(audit["failures"]) == 1
    assert len(calls) == 1 + same_day_inputs.EARNINGS_RETRIES


def test_estimated_calendar_lists_the_largest_companies_on_sessions_only(monkeypatch: pytest.MonkeyPatch) -> None:
    seen: dict[str, object] = {}

    def fake(ciks: dict, today: pd.Timestamp, days: list, cache: object) -> tuple[list, dict]:
        seen.update(ciks=ciks, days=[f"{day:%Y-%m-%d}" for day in days])
        return [{"report_date": pd.Timestamp("2027-01-05"), "symbol": "SMALL"}, {"report_date": pd.Timestamp("2027-01-05"), "symbol": "BIG"},
                {"report_date": pd.Timestamp("2027-01-04"), "symbol": "MID"}], {"ok": True, "estimated": True}

    monkeypatch.setattr(same_day_inputs, "estimate_earnings", fake)
    companies = pd.DataFrame({"ticker": ["SMALL", "MID", "BIG"], "name": ["Small Co", "Mid Co", "Big Co"], "cik": ["1", "2", "3"]})
    frame, audit = same_day_inputs.estimated_earnings_calendar(pd.Timestamp("2026-12-30"), companies, {"BIG": 9.0, "MID": 5.0}, limit=2)

    assert seen["days"] == ["2026-12-31", "2027-01-04", "2027-01-05", "2027-01-06"]  # not New Year's Day
    assert frame[["symbol", "name"]].values.tolist() == [["MID", "Mid Co"], ["BIG", "Big Co"]]
    assert frame["estimated"].all() and audit["ok"] is True and audit["rows"] == 2

from __future__ import annotations

import copy
import json
from pathlib import Path

import pandas as pd

from market_report_pipeline import realign_rate_dates as realign

TREASURY = pd.DataFrame(
    {
        "date": pd.to_datetime(["2026-11-24", "2026-11-25", "2026-11-27"]),
        "DGS10": [4.91, 4.85, 4.94],
        "DGS2": [4.63, 4.61, 4.69],
    }
)

# The 2026-11-30 report as published: FRED yields from 11/25 next to the 11/27 session.
BUNDLE = {
    "displayDate": "2026-11-30",
    "marketDate": "2026-11-27",
    "summary": {"state": {"state": "조정", "vix": 23.81, "breadth_above_ma50": 0.633}},
    "indices": [{"name": "S&P 500", "return_1d": 0.016}, {"name": "Russell 2000", "return_1d": 0.017}],
    "risks": [
        {"name": "US Dollar ETF proxy", "ticker": "UUP", "return_1d": 0.004, "return_5d": 0.003},
        {"name": "WTI Crude Oil", "ticker": "CL=F", "return_1d": -0.007, "return_5d": 0.01},
    ],
    "sectors": [
        {"sector": "Information Technology", "relative_1d": 0.02},
        {"sector": "Real Estate", "relative_1d": -0.01},
        {"sector": "Energy", "relative_1d": -0.003},
    ],
    "macro": [
        {"series": "DGS10", "value": 4.85, "change": -0.06, "unit": "%", "observation_date": "2026-11-25"},
        {"series": "DGS2", "value": 4.61, "change": -0.02, "unit": "%", "observation_date": "2026-11-25"},
        {"series": "CPIAUCSL", "value": 4.08, "change": 0.1, "unit": "%", "observation_date": "2026-10-01"},
        {"series": "BAMLH0A0HYM2", "value": 3.77, "change": 0.0, "unit": "%p", "observation_date": "2026-11-26"},
        {"series": "DGS10-DGS2", "value": 0.24, "change": None, "unit": "%p", "observation_date": "2026-11-27"},
    ],
    "macroAxes": [
        {"axis": "물가", "status": "재가속", "evidence": "unchanged"},
        {"axis": "금리·유동성", "status": "혼조·중립", "evidence": "10년물 변화 -0.06%p, 2년물 -0.02%p, 달러 5일 +0.3%"},
    ],
    "transmissions": [
        {"driver": "장기금리", "confirmation": "일치", "change": "미 10년물 직전 변화 -0.06%p"},
        {"driver": "유가", "confirmation": "변화 미미", "change": "WTI 1일 -0.7%"},
    ],
}


def _row(rows: list[dict], key: str, value: str) -> dict:
    return next(row for row in rows if row.get(key) == value)


def test_stored_report_gets_the_yields_of_its_own_market_date() -> None:
    original = copy.deepcopy(BUNDLE)

    result = realign.realign_bundle(BUNDLE, TREASURY)

    assert BUNDLE == original  # input untouched
    ten = _row(result["macro"], "series", "DGS10")
    assert (ten["value"], ten["observation_date"]) == (4.94, "2026-11-27")
    assert ten["change"] == 0.09
    spread = _row(result["macro"], "series", "DGS10-DGS2")
    assert spread["value"] == 0.25 and spread["observation_date"] == "2026-11-27"
    rate = _row(result["transmissions"], "driver", "장기금리")
    assert rate["change"] == "미 10년물 1일 변화 0.09%p"
    assert rate["confirmation"] != "일치"  # judged again on one session
    assert "10년물 변화 0.09%p" in _row(result["macroAxes"], "axis", "금리·유동성")["evidence"]
    # Everything else as published.
    assert _row(result["macroAxes"], "axis", "물가") == BUNDLE["macroAxes"][0]
    assert _row(result["transmissions"], "driver", "유가") == BUNDLE["transmissions"][1]
    assert _row(result["macro"], "series", "BAMLH0A0HYM2") == BUNDLE["macro"][3]
    assert (result["displayDate"], result["marketDate"]) == ("2026-11-30", "2026-11-27")
    assert result["rateRevision"]["matchesMarketDate"] is True
    assert result["rateRevision"]["previous"]["DGS10"] == {"value": 4.85, "change": -0.06, "observation_date": "2026-11-25"}
    assert realign.realign_bundle(result, TREASURY) is result  # re-runs change nothing


def test_bond_holiday_keeps_the_treasury_date_and_marks_the_mismatch() -> None:
    # Only the bond market closed on the market date: the latest Treasury day is used and its date kept.
    bundle = {**BUNDLE, "marketDate": "2026-11-26"}

    result = realign.realign_bundle(bundle, TREASURY)

    assert _row(result["macro"], "series", "DGS10")["observation_date"] == "2026-11-25"
    assert result["rateRevision"]["matchesMarketDate"] is False
    assert _row(result["transmissions"], "driver", "장기금리")["confirmation"] == "시점 불일치"


def test_treasury_never_moves_a_stored_yield_backwards() -> None:
    assert realign.realign_bundle(BUNDLE, TREASURY.iloc[:1]) is BUNDLE


def test_reports_already_on_their_market_date_stay_as_published() -> None:
    bundle = {**BUNDLE, "marketDate": "2026-11-25", "transmissions": [{"driver": "장기금리", "confirmation": "일치"}]}

    assert realign.realign_bundle(bundle, TREASURY) is bundle


class FakeStore:
    def __init__(self, objects: dict) -> None:
        self.objects, self.staged, self.commits = objects, {}, 0

    def load(self, key: str) -> dict | None:
        return self.objects.get(key)

    def stage(self, key: str, value: dict) -> None:
        self.staged[key] = value

    def commit(self, **kwargs: object) -> dict:
        self.commits += 1
        return {"releaseId": "r1"}


def _store() -> FakeStore:
    return FakeStore({"market-reports/index.json": {"reports": [{"displayDate": "2026-11-30"}]}, "market-reports/2026-11-30.json": BUNDLE})


def test_dry_run_only_writes_the_comparison(tmp_path: Path) -> None:
    store = _store()

    result = realign.run(store, tmp_path, dry_run=True, fetch=lambda years: TREASURY)

    assert result == {"dryRun": True, "reports": 1, "updated": 1}
    assert store.staged == {} and store.commits == 0
    summary = json.loads((tmp_path / "realign_rates_summary.json").read_text(encoding="utf-8"))
    assert summary["changes"][0]["before"] == "4.85% (-0.06) @ 2026-11-25"
    assert summary["changes"][0]["after"] == "4.94% (+0.09) @ 2026-11-27"


def test_publish_stages_only_changed_reports_and_leaves_the_index(tmp_path: Path) -> None:
    store = _store()

    result = realign.run(store, tmp_path, dry_run=False, fetch=lambda years: TREASURY)

    assert result["updated"] == 1 and store.commits == 1
    assert list(store.staged) == ["market-reports/2026-11-30.json"]

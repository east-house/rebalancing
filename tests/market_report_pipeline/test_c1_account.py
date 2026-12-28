import json

import pytest

from market_report_pipeline import c1_account
from market_report_pipeline.report_store import ReportStore
from test_report_integrity import FakeS3


def _store(days):
    store = ReportStore(FakeS3(), "b", "portfolio")
    store.stage("portfolio-reports/index.json", {"reports": [{"reportDate": day} for day in days]})
    for day in days:
        store.stage(f"portfolio-reports/{day}.json", {"report_date_kst": day})
        store.stage(f"portfolio-reports/core-quotes/{day}.json", {"report_date_kst": day})
    store.commit()
    return store


def _account(days, halted=None):
    return {"version": 3, "strategy": "c1", "startDate": "2026-08-17", "initialCapital": 10000,
            "days": [{"reportDate": day, "equity": 10000 + i} for i, day in enumerate(days)], "trades": [],
            "shared": {"updatedAt": "2026-12-28T10:30:00+00:00", "halted": halted}}


def test_exports_only_reports_after_the_last_day_and_publishes_the_advanced_account():
    store = _store(["2026-08-14", "2026-08-17", "2026-08-18", "2026-08-19"])
    store.stage(c1_account.ACCOUNT_KEY, _account(["2026-08-17"]))
    store.commit()
    seen = {}

    def runner(folder, previous, output):
        seen["files"] = sorted(str(path.relative_to(folder)).replace("\\", "/") for path in folder.rglob("*.json"))
        seen["previous"] = json.loads(open(previous, encoding="utf-8").read())["days"]
        output.write_text(json.dumps(_account(["2026-08-17", "2026-08-18", "2026-08-19"])), encoding="utf-8")

    result = c1_account.update_c1_account(store, runner)
    assert seen["files"] == ["portfolio-reports/2026-08-18.json", "portfolio-reports/2026-08-19.json",
                             "portfolio-reports/core-quotes/2026-08-18.json", "portfolio-reports/core-quotes/2026-08-19.json",
                             "portfolio-reports/index.json"]
    assert [day["reportDate"] for day in seen["previous"]] == ["2026-08-17"]
    assert result["c1Account"] == "published" and result["through"] == "2026-08-19"
    assert len(store.load(c1_account.ACCOUNT_KEY)["days"]) == 3


def test_a_halted_account_that_did_not_move_is_not_republished():
    halted = {"reportDate": "2026-08-18", "reason": "2026-08-18: missing close"}
    store = _store(["2026-08-17", "2026-08-18"])
    store.stage(c1_account.ACCOUNT_KEY, _account(["2026-08-17"], halted))
    store.commit()
    release = store.manifest["releaseId"]
    runner = lambda folder, previous, output: output.write_text(json.dumps(_account(["2026-08-17"], halted)), encoding="utf-8")
    assert c1_account.update_c1_account(store, runner)["c1Account"] == "unchanged"
    assert store.manifest["releaseId"] == release


def test_rejects_an_account_that_rewrites_published_days_or_changes_settings():
    store = _store(["2026-08-17", "2026-08-18"])
    store.stage(c1_account.ACCOUNT_KEY, _account(["2026-08-17"]))
    store.commit()
    rewritten = lambda folder, previous, output: output.write_text(json.dumps(_account(["2026-08-18"])), encoding="utf-8")
    with pytest.raises(ValueError, match="rewrote"):
        c1_account.update_c1_account(store, rewritten)
    other = {**_account(["2026-08-17", "2026-08-18"]), "initialCapital": 2819}
    with pytest.raises(ValueError, match="settings"):
        c1_account.update_c1_account(store, lambda folder, previous, output: output.write_text(json.dumps(other), encoding="utf-8"))

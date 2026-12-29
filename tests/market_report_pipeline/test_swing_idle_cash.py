import json

import pytest

from market_report_pipeline import swing_account as swing, swing_idle_cash as idle

DAYS = [{"date": "2026-12-07", "cash": 8000.0}, {"date": "2026-12-08", "cash": 8000.0}, {"date": "2026-12-09", "cash": 5000.0}]
CLOSES = {"2026-12-07": 100.0, "2026-12-08": 101.0, "2026-12-09": 101.0}


def test_cash_earns_the_return_from_the_close_it_was_held_at_and_pays_fees_on_changes():
    result = idle.idle_cash(DAYS, CLOSES, 0.001)
    # Buy 8000 (fee 8) → 7992 × 1% = 79.92 → sell 3000 (fee 3)
    assert [row["gain"] for row in result["days"]] == [-8.0, 71.92, 68.92]
    assert result["fees"] == 11.0 and result["ticker"] == "BIL"


def test_stops_before_a_missing_price():
    result = idle.idle_cash(DAYS, {"2026-12-07": 100.0, "2026-12-09": 101.0}, 0.0)
    assert [row["date"] for row in result["days"]] == ["2026-12-07"]
    assert idle.idle_cash(DAYS, {"2026-12-08": 100.0}, 0.0) is None
    assert idle.idle_cash([], CLOSES, 0.0) is None


def test_refreshes_only_when_the_account_has_a_newer_settled_session():
    calls = []
    load = lambda first, last: calls.append((first, last)) or CLOSES
    account = {"days": DAYS, "feeRate": 0.001}
    first = idle.refreshed(account, load)
    assert calls == [("2026-12-07", "2026-12-09")]
    assert idle.refreshed({**account, "idleCash": first}, load) is None
    assert len(calls) == 1
    older = {**first, "days": first["days"][:2]}
    assert idle.refreshed({**account, "idleCash": older}, load) == first
    # The new session's price is not out yet: keep the saved comparison.
    assert idle.refreshed({**account, "idleCash": older}, lambda *_: {k: v for k, v in CLOSES.items() if k != "2026-12-09"}) is None


class Store:
    def __init__(self, account):
        self.account, self.staged, self.commits = account, {}, []

    def load(self, key):
        return self.account if key == swing.INDEX_KEY else {**swing.empty_record("2026-12-09"), "closed": True}

    def stage(self, key, value):
        self.staged[key] = value

    def commit(self, **kwargs):
        self.commits.append(kwargs)


@pytest.fixture
def store(monkeypatch):
    account = {**swing.new_account("2026-12-07"), "days": DAYS, "sessions": ["2026-12-09"], "updatedAt": "saved"}
    fake = Store(account)
    monkeypatch.setattr(swing.ReportStore, "from_environment", lambda product: fake)
    monkeypatch.setattr(swing, "run", lambda account, *a, **k: (account, {}))
    monkeypatch.setattr(swing, "collect_research", lambda *a, **k: ({}, {}))
    return fake


def test_a_run_with_no_account_change_still_publishes_a_missing_comparison(store, monkeypatch):
    monkeypatch.setattr(idle, "load_closes", lambda first, last: CLOSES)
    assert swing.main(["--now", "2026-12-10T00:00:00Z"]) == 0
    saved = store.staged[swing.INDEX_KEY]
    assert saved["idleCash"]["days"][-1]["date"] == "2026-12-09"
    # The account, its time and its job record stay as they were.
    assert {k: v for k, v in saved.items() if k != "idleCash"} == store.account
    assert store.commits == [{}]


def test_a_price_failure_leaves_the_account_alone(store, monkeypatch, capsys):
    def fail(first, last):
        raise RuntimeError("no price")
    monkeypatch.setattr(idle, "load_closes", fail)
    assert swing.main(["--now", "2026-12-10T00:00:00Z"]) == 0
    out = capsys.readouterr().out
    assert "::warning title=swing idle cash" in out
    assert json.loads(out.strip().splitlines()[-1])["status"] == "idle"
    assert not store.commits

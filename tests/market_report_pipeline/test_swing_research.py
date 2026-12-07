from datetime import datetime, timedelta, timezone

from market_report_pipeline import swing_account as swing, swing_research as research

DAY = "2026-12-07"  # a Monday XNYS session; the open is 14:30 UTC (EST)
OPEN = datetime(2026, 12, 7, 14, 30, tzinfo=timezone.utc)
ITEM = {"ticker": "AAA", "name": "Alpha", "kind": "종목", "setup": "돌파", "reference": 100.0, "stop": 95.0,
        "stopBasis": "돌파 전 고점", "atr": 2.5, "target1": 105.0, "target2": 110.0, "mddTarget": 108.0}
UNIVERSE = [{"ticker": "AAA", "setup": "돌파", "priority": True, "level": {"atr14": 2.5}},
            {"ticker": "CCC", "setup": "돌파", "priority": True, "level": None},
            {"ticker": "DDD", "setup": "전환 관찰", "priority": False, "level": None}]
PLAN = {"displayDate": DAY, "marketDate": "2026-12-04", "tradeDate": DAY,
        "candidates": [ITEM, {**ITEM, "ticker": "CCC", "stop": 200.0}],
        "research": {"market": {"state": "상승 추세", "risk": "보통"}, "universe": UNIVERSE}}


def at(minutes: float) -> datetime:
    return OPEN + timedelta(minutes=minutes)


def account_bars(ticker, start, end, need=None):
    series = [[int(at(m).timestamp()), o, h, l, c, 1000] for m, o, h, l, c in [(0, 100, 101, 99, 100), (60, 100, 102, 99, 101)]]
    return [bar for bar in series if start.timestamp() <= bar[0] <= end.timestamp()]


def closed_day():
    """AAA bought at the open, CCC skipped (opens under its stop), the session closed."""
    account, records = None, {}
    for now in (at(1), at(400)):
        account, changed = swing.run(account, records, now, lambda day: PLAN, account_bars)
        records = {**records, **changed}
    return account, records


class Bars:
    """Every ticker gets one bar at the open; listed tickers fail."""

    def __init__(self, failing=()):
        self.failing, self.used, self.asked = set(failing), {}, []

    def __call__(self, ticker, start, end, need):
        self.asked.append((ticker, start, end))
        if ticker in self.failing:
            raise RuntimeError("no data")
        self.used[ticker] = "메리츠"
        return [[int(OPEN.timestamp()), 1, 1, 1, 1, 100]]


class Store:
    def __init__(self, saved=None):
        self.saved = dict(saved or {})

    def keys(self, prefix):
        return sorted(key for key in self.saved if key.startswith(prefix))

    def load(self, key):
        return self.saved.get(key)


def test_a_closed_session_keeps_every_candidate_and_what_the_account_did():
    account, records = closed_day()
    previous = {"tracking": {"OLD": 3, "GONE": 1, "AAA": 5}}
    source = Bars(failing={"IWM"})
    record = research.collect(DAY, PLAN, account, records[DAY], previous, source, lambda *a: [[1, 2, 2, 2, 2, None]], at(400))

    decisions = {row["ticker"]: row["account"] for row in record["universe"]}
    assert decisions["AAA"] == {"planned": True, "bought": True, "skipped": None}
    assert decisions["CCC"] == {"planned": True, "bought": False, "skipped": "매수가가 손절선 아래"}
    assert decisions["DDD"] == {"planned": False, "bought": False, "skipped": None}
    assert record["market"] == {"state": "상승 추세", "risk": "보통"}
    # Earlier candidates count down (GONE expires); today's candidates start over.
    assert record["tracking"] == {"OLD": 2, "AAA": 20, "CCC": 20, "DDD": 20}
    assert sorted(record["bars"]) == ["AAA", "CCC", "DDD", "OLD", "QQQ", "SPY", "^VIX"]
    assert record["errors"] == {"IWM": "RuntimeError: no data"}
    assert record["sources"]["^VIX"] == "Yahoo" and record["sources"]["SPY"] == "메리츠"
    # Pre-market from 04:00 New York time; the end is capped at the run's time.
    _, start, end = source.asked[0]
    assert start == OPEN - swing.PREMARKET and end == at(400)
    assert record["account"]["trades"] == [t for t in account["trades"] if t["date"] == DAY]


def test_collects_each_closed_session_once_and_retries_a_failure():
    account, records = closed_day()
    store = Store()

    def broken(day):
        raise RuntimeError("report missing")
    collected, status = swing.collect_research(store, account, records, at(400), broken, Bars())
    assert collected == {} and status[DAY].startswith("failed: RuntimeError")

    collected, status = swing.collect_research(store, account, records, at(400), lambda day: PLAN, Bars())
    assert list(collected) == [DAY] and status[DAY] == "7 tickers"

    store.saved[research.research_key(DAY)] = collected[DAY]
    assert swing.collect_research(store, account, records, at(460), lambda day: PLAN, Bars()) == ({}, {})


def test_an_open_session_or_no_account_collects_nothing():
    account, changed = swing.run(None, {}, at(1), lambda day: PLAN, account_bars)
    assert swing.collect_research(Store(), account, changed, at(1), lambda day: PLAN, Bars()) == ({}, {})
    assert swing.collect_research(Store(), None, {}, at(1), lambda day: PLAN, Bars()) == ({}, {})


def test_tracking_starts_from_the_latest_earlier_record():
    store = Store({research.research_key("2026-12-03"): {"tracking": {"X": 9}},
                   research.research_key("2026-12-04"): {"tracking": {"Y": 4}},
                   research.research_key("2026-12-08"): {"tracking": {"Z": 1}}})
    assert research.previous_record(set(store.saved), DAY, store.load) == {"tracking": {"Y": 4}}
    assert research.previous_record(set(), DAY, store.load) is None

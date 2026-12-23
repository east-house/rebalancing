import pytest

from market_report_pipeline import swing_backtest as bt
from market_report_pipeline import swing_rebuild as rebuild

# 2026-12-07..08 are XNYS sessions (Mon-Tue); 14:30-21:00 UTC is 09:30-16:00 New York.
OPEN = {"2026-12-07": 1796653800, "2026-12-08": 1796740200}


def item(ticker, setup="추세 추종", stop=95.0, target1=105.0):
    return {"ticker": ticker, "name": ticker, "kind": "종목", "setup": setup, "reference": 100.0, "stop": stop,
            "stopBasis": "50일선", "atr": 2.5, "target1": target1, "target2": 110.0, "mddTarget": None}


def plan(day, items, state="하락 추세", size=0.25):
    return {"displayDate": day, "marketDate": day, "tradeDate": day, "sizeMultiplier": size, "candidates": items,
            "research": {"market": {"state": state, "eventGate": None}, "universe": []}}


def research(day, bars, trades=()):
    """bars: {ticker: [(minutes after the open, o, h, l, c)]}; a bar before the open is pre-market."""

    start = OPEN[day]
    return {"date": day, "session": {"open": f"{day}T14:30:00Z", "close": f"{day}T21:00:00Z"},
            "universe": [{"ticker": ticker, "priority": True} for ticker in bars],
            "account": {"trades": list(trades)}, "sources": {ticker: "메리츠" for ticker in bars},
            "bars": {t: [[start + m * 60, o, h, l, c, 1000] for m, o, h, l, c in rows] for t, rows in bars.items()}}


OLD_BUY = {"id": "2026-12-07-1", "date": "2026-12-07", "at": "2026-12-07T14:30:00Z", "ticker": "AAA", "side": "BUY",
           "shares": 19, "price": 100.0, "fee": 1.9, "realizedPnl": 0.0, "reason": "장 시작 매수"}
OLD = {"sessions": ["2026-12-07", "2026-12-08"], "trades": [OLD_BUY], "positions": [],
       "days": [{"date": "2026-12-08", "returnRate": -0.02, "equity": 9800.0}]}
CLOSED = {day: {"closed": True, "stages": {"open": f"{day}T14:31:10Z", "checks": [], "close": f"{day}T21:35:00Z"}}
          for day in OLD["sessions"]}


def data():
    flat = [(-30, 99, 99, 99, 99), (0, 100, 101, 99, 100), (5, 100, 101, 99, 100.5)]
    plans = {"2026-12-07": plan("2026-12-07", [item("AAA", setup="돌파"), item("BBB")]),
             "2026-12-08": plan("2026-12-08", [item("BBB")])}
    records = {"2026-12-07": research("2026-12-07", {"AAA": flat, "BBB": flat}, trades=[OLD_BUY]),
               "2026-12-08": research("2026-12-08", {"BBB": [(0, 101, 106, 100, 105), (5, 105, 105, 104, 104.5)]})}
    return plans, records


def test_rebuilds_every_session_under_the_current_rules():
    plans, records = data()
    account, sessions, _ = rebuild.rebuild(OLD, CLOSED, records, plans.get)
    # The old account bought the 돌파 AAA; the current rules skip it in 하락 추세 and buy BBB at ×0.25.
    buys = [(t["date"], t["ticker"], t["shares"], t["price"]) for t in account["trades"] if t["side"] == "BUY"]
    assert buys == [("2026-12-07", "BBB", 4, 100)]
    assert sessions["2026-12-07"]["candidates"][0]["skipped"] == "하락 추세 돌파 제외"
    # 12-08: the first point (105) is hit, so two of four shares are sold there.
    sells = [(t["date"], t["shares"], t["price"], t["reason"]) for t in account["trades"] if t["side"] == "SELL"]
    assert sells == [("2026-12-08", 2, 105.0, "1차 익절(일부)")]
    assert account["sessions"] == OLD["sessions"] and [d["date"] for d in account["days"]] == OLD["sessions"]
    assert account["startDate"] == "2026-12-07"


def test_session_records_keep_the_real_run_times_and_say_they_were_rebuilt():
    plans, records = data()
    _, sessions, _ = rebuild.rebuild(OLD, CLOSED, records, plans.get)
    first = sessions["2026-12-07"]
    assert first["stages"] == CLOSED["2026-12-07"]["stages"] and first["closed"]
    assert first["note"] == rebuild.NOTE
    assert set(first["bars"]) == {"BBB"} and first["bars"]["BBB"][0][1] == 99  # pre-market kept for the chart
    assert first["sources"]["BBB"] == "메리츠"


def test_research_records_carry_the_rebuilt_account():
    plans, records = data()
    account, _, updated = rebuild.rebuild(OLD, CLOSED, records, plans.get)
    first = updated["2026-12-07"]
    assert [t["ticker"] for t in first["account"]["trades"]] == ["BBB"]
    decisions = {row["ticker"]: row["account"] for row in first["universe"]}
    assert decisions["AAA"] == {"planned": True, "bought": False, "skipped": "하락 추세 돌파 제외"}
    assert decisions["BBB"]["bought"] is True
    assert updated["2026-12-08"]["account"]["summary"]["equity"] == account["days"][-1]["equity"]


def test_the_rebuild_matches_the_replay_of_the_current_rules():
    plans, records = data()
    account, _, updated = rebuild.rebuild(OLD, CLOSED, records, plans.get)
    assert abs(rebuild.replay_gap(plans.get, updated, account)) < 1e-9
    assert bt.ACCOUNT_HISTORY == (("", bt.CURRENT_RULES),)  # rebuilt under the four-phase rules (2026-12-23)


def test_refuses_without_a_research_record_or_before_the_session_is_settled():
    plans, records = data()
    with pytest.raises(SystemExit, match="research records missing for 2026-12-08"):
        rebuild.rebuild(OLD, CLOSED, {"2026-12-07": records["2026-12-07"]}, plans.get)
    with pytest.raises(SystemExit, match="not settled yet: 2026-12-08"):
        rebuild.rebuild(OLD, {**CLOSED, "2026-12-08": {"closed": False}}, records, plans.get)


def test_summary_compares_the_old_and_rebuilt_accounts():
    plans, records = data()
    account, _, _ = rebuild.rebuild(OLD, CLOSED, records, plans.get)
    result = rebuild.summary(OLD, account)
    assert result["before"]["returnPct"] == -2.0 and result["before"]["buys"] == 1
    assert result["after"]["buys"] == 1 and result["after"]["positions"] == ["BBB 2"]


def test_record_bars_fetch_a_ticker_the_record_lacks_once_and_keep_it():
    calls = []

    def fetch(ticker, start, end):
        calls.append(ticker)
        return [[int(start.timestamp()), 1.0, 1.0, 1.0, 1.0]]

    bars = rebuild.RecordBars({"date": "2026-12-07", "bars": {"AAA": []}, "sources": {"AAA": "메리츠"}}, fetch)
    session = rebuild.swing.session_of("2026-12-07")
    assert bars("XLK", session.open, session.close, session.close) == [[int(session.open.timestamp()), 1.0, 1.0, 1.0, 1.0]]
    bars("XLK", session.open, session.close, session.close)
    bars("AAA", session.open, session.close, session.close)
    assert calls == ["XLK"] and list(bars.added) == ["XLK"] and bars.used["XLK"] == "Yahoo"

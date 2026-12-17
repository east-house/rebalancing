from market_report_pipeline import swing_backtest as bt
from market_report_pipeline import swing_replay as replay

# 2026-12-07..09 are XNYS sessions (Mon-Wed); 14:30-21:00 UTC is 09:30-16:00 New York.
OPEN = {"2026-12-07": 1796653800, "2026-12-08": 1796740200, "2026-12-09": 1796826600}


def item(ticker, setup="눌림 매수", stop=95.0, target1=105.0):
    return {"ticker": ticker, "name": ticker, "kind": "종목", "setup": setup, "reference": 100.0, "stop": stop,
            "stopBasis": "20일 저점", "atr": 2.5, "target1": target1, "target2": 110.0, "mddTarget": None}


def plan(day, items, state="상승 집중", size=1.0):
    return {"displayDate": day, "marketDate": day, "tradeDate": day, "sizeMultiplier": size, "candidates": items,
            "research": {"market": {"state": state, "eventGate": None}, "universe": []}}


def record(day, bars, trades=(), equity=None):
    """bars: {ticker: [(minutes after the open, o, h, l, c)]}; a bar before the open is pre-market."""

    start = OPEN[day]
    session = {"open": f"{day}T14:30:00Z", "close": f"{day}T21:00:00Z"}
    summary = {} if equity is None else {"summary": {"equity": equity}}
    return {"date": day, "session": session, "account": {"trades": list(trades), **summary},
            "bars": {t: [[start + m * 60, o, h, l, c, 1000] for m, o, h, l, c in rows] for t, rows in bars.items()}}


def test_buys_at_the_first_regular_bar_skips_the_entry_bar_and_stops_on_a_later_bar():
    # The pre-market bar and the entry bar both reach the stop; only the 10:35 bar counts.
    day = "2026-12-07"
    rec = record(day, {"AAA": [(-60, 90, 91, 89, 90), (0, 100, 101, 94, 100), (5, 100, 101, 99, 100), (65, 99, 99, 94, 95)]})
    account, curve, _ = replay.simulate(bt.Variant("t", skip_setup=""), {day: plan(day, [item("AAA")])}, [rec])
    assert [(t["side"], t["price"], t["at"]) for t in account["trades"]] == [
        ("BUY", 100, "2026-12-07T14:30:00Z"), ("SELL", 95, "2026-12-07T15:35:00Z")]
    assert curve[-1][1] == account["cash"]


def test_rules_follow_the_variant_and_count_buys_that_differ_from_the_current_rules():
    day = "2026-12-07"
    flat = [(0, 100, 101, 99, 100), (5, 100, 101, 99, 100)]
    rec = record(day, {"AAA": flat, "BBB": flat})
    plans = {day: plan(day, [item("AAA", setup="돌파"), item("BBB")], state="하락 추세", size=0.25)}
    rows, accounts = replay.rows(plans, [rec])
    by_name = {row["name"]: row for row in rows}
    assert [t["ticker"] for t in accounts[bt.CURRENT]["trades"]] == ["BBB"]  # H-08: no 돌파 in 하락 추세
    assert by_name["비중만(12/09~12/15)"]["changed"] == 1 and by_name[bt.CURRENT]["changed"] == 0
    assert accounts["비중 없음(12/08까지)"]["trades"][0]["shares"] == 19  # full slot, ×0.25 gives 4


def test_the_accuracy_check_lists_buys_that_differ_from_the_account():
    day = "2026-12-07"
    actual = [{"date": day, "ticker": "AAA", "side": "BUY", "shares": 19, "price": 100.0, "reason": "장 시작 매수"},
              {"date": day, "ticker": "CCC", "side": "BUY", "shares": 1, "price": 50.0, "reason": "장 시작 매수 (지연)"}]
    rec = record(day, {"AAA": [(0, 100, 101, 99, 100)]}, trades=actual)
    account, _, _ = replay.simulate(bt.Variant("t", sized=False, skip_setup=""), {day: plan(day, [item("AAA")])}, [rec])
    assert replay.accuracy([rec], account) == ["2026-12-07 CCC: 계좌는 매수, 재현은 매수 안 함"]


def test_verdict_needs_a_better_return_no_worse_drawdown_and_enough_changed_buys():
    current = {"name": bt.CURRENT, "return": 0.01, "mdd": -0.02, "changed": 0, "entries": 10}
    assert replay._verdict(current, current) == "기준(현재 규칙)"
    assert replay._verdict({"name": "x", "return": 0.02, "mdd": -0.01, "changed": 10, "entries": 5}, current) == "기준 충족"
    assert replay._verdict({"name": "x", "return": 0.02, "mdd": -0.03, "changed": 3, "entries": 10}, current) == \
        "미충족: 낙폭이 더 큼, 다른 거래 3건 < 10"


def test_a_rule_that_wins_by_not_buying_does_not_meet_the_bar():
    current = {"name": bt.CURRENT, "return": -0.003, "mdd": -0.006, "changed": 0, "entries": 10}
    idle = {"name": "x", "return": 0.0, "mdd": 0.0, "changed": 10, "entries": 0}
    assert replay._verdict(idle, current) == "미충족: 매수 0건이 현재 규칙 10건의 50% 미만"
    assert replay._verdict({**idle, "entries": 4}, current).endswith("매수 4건이 현재 규칙 10건의 50% 미만")


def test_a_long_record_adds_the_recent_window_to_the_table_and_the_verdict(monkeypatch):
    monkeypatch.setattr(replay, "RECENT_SESSIONS", 1)
    first = record("2026-12-07", {"AAA": [(0, 100, 101, 99, 100)]}, equity=10_000.0)
    second = record("2026-12-08", {"AAA": [(0, 100, 101, 99, 100)]}, equity=10_000.0)
    text = replay.report({"2026-12-07": plan("2026-12-07", [item("AAA")])}, [first, second])
    assert "| 규칙 | 수익률 | 최대 낙폭 | 최근 1세션 | 매수 |" in text
    current = {"name": bt.CURRENT, "return": 0.0, "mdd": 0.0, "changed": 0, "recent": 0.01, "entries": 1}
    assert "최근 1세션 수익률이 낮음" in replay._verdict(
        {"name": "x", "return": 0.1, "mdd": 0.0, "changed": 20, "recent": 0.0, "entries": 1}, current)


def test_report_shows_the_account_and_names_sessions_without_a_record_or_plan():
    first = record("2026-12-07", {"AAA": [(0, 100, 101, 99, 100)]}, equity=10_000.0)
    third = record("2026-12-09", {"AAA": [(0, 100, 101, 99, 100)]}, equity=9_900.0)
    text = replay.report({"2026-12-07": plan("2026-12-07", [item("AAA")])}, [third, first])
    assert text.startswith(f"{replay.HEADING}: 실증기간 (5분봉, 계좌 단위: 2026-12-07 계좌 시작 ~ 2026-12-09, 기록 2세션)")
    assert "| **실제 계좌** | -1.00% | -1.00% |" in text
    assert "계획이 없는 세션(그날 매수 없이 보유만 처리): 2026-12-09" in text
    assert "기록이 없는 세션(가격을 몰라 손절·익절 확인 없이 건너뜀): 2026-12-08" in text
    assert "### 재현 정확도" in text

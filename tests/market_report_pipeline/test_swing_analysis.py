import json
from datetime import timedelta

from market_report_pipeline import swing_analysis as analysis
from market_report_pipeline.swing_account import FEE_RATE, session_of

DAYS = ("2026-12-07", "2026-12-08", "2026-12-09")  # consecutive XNYS sessions


def stamp(day: str, minutes: float) -> int:
    return int((session_of(day).open + timedelta(minutes=minutes)).timestamp())


def bar(day: str, minutes: float, o: float, h: float, l: float, c: float) -> list:
    return [stamp(day, minutes), o, h, l, c, 100]


def row(ticker: str, *, stop: float = 95.0, entry: float = 100.0, priority: bool = True, bought: bool = True) -> dict:
    # ATR 2.5: the first point (2 ATR) is 105, the second (4 ATR) 110.
    return {"ticker": ticker, "setup": "돌파", "priority": priority, "account": {"bought": bought},
            "plan": {"entry": entry, "stop": stop, "targets": [{"atr": 2, "price": entry + 5}, {"atr": 4, "price": entry + 10}]},
            "mddTarget": {"price": 108.0}}


def record(day: str, universe: list[dict], bars: dict, trades: list | None = None) -> dict:
    session = session_of(day)
    iso = lambda value: value.isoformat().replace("+00:00", "Z")  # noqa: E731
    return {"date": day, "session": {"open": iso(session.open), "close": iso(session.close)},
            "market": {"state": "상승 추세", "risk": "보통"}, "universe": universe, "bars": bars,
            "account": {"trades": trades or []}}


def only(trades, scenario=analysis.SCENARIOS[0].name, ticker="AAA"):
    return next(t for t in trades if t.scenario == scenario and t.ticker == ticker)


def test_the_entry_bar_is_not_checked_and_the_stop_fills_at_the_stop_or_a_lower_open():
    bars = {"AAA": [bar(DAYS[0], -60, 90, 90, 90, 90),  # pre-market, ignored
                    bar(DAYS[0], 0, 100, 100, 94, 96),  # entry bar: touches the stop, not checked
                    bar(DAYS[0], 5, 93, 93, 92, 92)]}  # opens under the stop
    trades, _ = analysis.replay([record(DAYS[0], [row("AAA")], bars)])
    trade = only(trades)
    assert trade.entry == 100 and trade.exits == "손절" and trade.finished
    assert abs(trade.ret - (93 * (1 - FEE_RATE) / (100 * (1 + FEE_RATE)) - 1)) < 1e-12
    assert abs(trade.mae - (-0.08)) < 1e-12


def test_half_at_the_first_point_then_the_nearer_of_mdd_and_the_second_point():
    first = {"AAA": [bar(DAYS[0], 0, 100, 100, 99, 100), bar(DAYS[0], 5, 101, 106, 101, 105)]}
    second = {"AAA": [bar(DAYS[1], 0, 105, 109, 104, 108)]}  # MDD 108 < second point 110
    trades, _ = analysis.replay([record(DAYS[0], [row("AAA")], first), record(DAYS[1], [], second)])
    trade = only(trades)
    assert trade.exits == "1차 익절·MDD 익절" and trade.sessions == 2 and trade.finished
    expected = (0.5 * 105 + 0.5 * 108) * (1 - FEE_RATE) / (100 * (1 + FEE_RATE)) - 1
    assert abs(trade.ret - expected) < 1e-12


def test_alternative_entry_time_and_atr_stop():
    bars = {"AAA": [bar(DAYS[0], m, 100 + m / 100, 100 + m / 100, 99 + m / 100, 100 + m / 100) for m in range(0, 390, 5)]}
    trades, _ = analysis.replay([record(DAYS[0], [row("AAA")], bars)])
    assert only(trades, "30분 뒤 매수").entry == 100.3
    one_atr = only(trades, "손절 1 ATR")
    assert one_atr.stop == 97.5 and one_atr.stop_atr == 1.0


def test_a_missing_session_leaves_the_trade_unfinished_at_the_last_close():
    first = {"AAA": [bar(DAYS[0], 0, 100, 100, 99, 100), bar(DAYS[0], 5, 100, 101, 99, 101)]}
    later = {"AAA": [bar(DAYS[2], 0, 50, 50, 50, 50)]}  # after the gap: never reached
    trades, _ = analysis.replay([record(DAYS[0], [row("AAA")], first), record(DAYS[2], [], later)])
    trade = only(trades)
    assert not trade.finished and trade.exits == "보유 중" and trade.sessions == 1
    assert abs(trade.ret - (101 * (1 - FEE_RATE) / (100 * (1 + FEE_RATE)) - 1)) < 1e-12


def test_ten_sessions_without_the_first_point_exit_at_the_close():
    days = [d.date().isoformat() for d in analysis.market_calendar(2026).sessions_in_range("2026-12-07", "2026-12-31")][:11]
    records = [record(day, [row("AAA")] if i == 0 else [], {"AAA": [bar(day, 0, 100, 101, 99, 100), bar(day, 5, 100, 101, 99, 100.5)]})
               for i, day in enumerate(days)]
    trade = only(analysis.replay(records)[0])
    assert trade.exits == "10일 1차 미도달" and trade.sessions == 10 and trade.finished


def test_skips_and_unplanned_rows_are_counted_and_the_account_is_reconciled():
    universe = [row("AAA"), row("BBB", stop=101.0, bought=False), {"ticker": "CCC", "priority": False, "plan": None}]
    bars = {"AAA": [bar(DAYS[0], 0, 100, 100, 99, 100)], "BBB": [bar(DAYS[0], 0, 100, 100, 99, 100)]}
    buys = [{"date": DAYS[0], "ticker": "AAA", "side": "BUY", "price": 100.0},
            {"date": DAYS[0], "ticker": "ZZZ", "side": "BUY", "price": 10.0}]
    records = [record(DAYS[0], universe, bars, buys)]
    trades, skipped = analysis.replay(records)
    assert skipped["현재 규칙: 매수가가 손절선 아래"] == 1
    assert analysis.reconcile(records, trades) == ["2026-12-07 ZZZ: 재현 거래 없음"]
    text = analysis.report(records, trades, skipped, analysis.forward_returns(records))
    assert "재현하지 못한 후보: 1건" in text and "ZZZ" in text


def test_forward_returns_follow_the_candidate_across_sessions():
    first = {"AAA": [bar(DAYS[0], 0, 100, 100, 99, 99), bar(DAYS[0], 385, 99, 99, 98, 98)],
             "CCC": [bar(DAYS[0], 0, 50, 50, 50, 50)]}
    second = {"AAA": [bar(DAYS[1], 0, 98, 103, 98, 102)]}
    unplanned = {"ticker": "CCC", "priority": False, "plan": None}  # no trade plan, still followed
    rows = analysis.forward_returns([record(DAYS[0], [row("AAA"), unplanned], first), record(DAYS[1], [], second)])
    assert [r["ticker"] for r in rows] == ["AAA", "CCC"] and rows[1]["r1"] == 0.0 and rows[1]["r5"] is None
    assert abs(rows[0]["r1"] - (-0.02)) < 1e-12
    assert rows[0]["r5"] is None and rows[0]["r10"] is None


def test_main_writes_the_report_and_trades(tmp_path):
    folder = tmp_path / "records"
    folder.mkdir()
    data = record(DAYS[0], [row("AAA")], {"AAA": [bar(DAYS[0], 0, 100, 100, 99, 100)]})
    (folder / f"{DAYS[0]}.json").write_text(json.dumps(data), encoding="utf-8")
    assert analysis.main(["--dir", str(folder), "--out", str(tmp_path / "out")]) == 0
    assert "# 스윙 전략 분석" in (tmp_path / "out" / "report.md").read_text(encoding="utf-8")
    assert (tmp_path / "out" / "trades.csv").read_text(encoding="utf-8-sig").startswith("scenario,day,ticker")

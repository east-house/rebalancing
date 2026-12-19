from market_report_pipeline import swing_backtest as bt
from market_report_pipeline import swing_picks as picks


def row(ticker, setup="추세 추종", rank=1, stop_pct=-0.03, *, wide=False, warnings=(), momentum=0.0, basis="50일선"):
    entry = 100.0
    stop = entry * (1 + stop_pct)
    return {"ticker": ticker, "name": ticker, "kind": "종목", "setup": setup, "groupRank": rank, "return20d": momentum,
            "warnings": list(warnings), "mddTarget": {"price": 120.0},
            "plan": {"entry": entry, "stop": stop, "stopBasis": basis, "stopPct": stop_pct, "wide": wide,
                     "targets": [{"atr": 2, "price": 104.0}, {"atr": 4, "price": 108.0}]}}


def plan(rows, candidates=None):
    return {"tradeDate": "2026-10-01", "sizeMultiplier": 1.0, "candidates": candidates or [],
            "research": {"market": {"state": "상승 집중", "eventGate": None}, "universe": rows}}


def test_the_report_order_filters_and_orders_like_the_trading_page():
    rows = [row("TRD", "추세 추종", rank=1), row("BRK", "돌파", rank=2, stop_pct=-0.05), row("BRK2", "돌파", rank=2, stop_pct=-0.02),
            row("WIDE", "돌파", wide=True), row("ERN", "돌파", warnings=("매매일 실적 발표",)), row("WATCH", "전환 관찰"),
            row("NOBASIS", "눌림 매수", basis=None)]
    tickers = [item["ticker"] for item in picks.picked(plan(rows), picks.REPORT_ORDER)]
    # 돌파 first (shorter stop first), then 눌림 매수 (dropped: no stop basis), then 추세 추종.
    assert tickers == ["BRK2", "BRK", "TRD"]
    item = picks.picked(plan(rows), picks.REPORT_ORDER)[0]
    assert item["reference"] == 100.0 and item["target1"] == 104.0 and item["atr"] == 2.0 and item["mddTarget"] == 120.0


def test_other_orders_pick_other_candidates_and_the_default_keeps_the_report_list():
    rows = [row(f"T{i}", "돌파", rank=1, momentum=i / 100) for i in range(7)]
    report = [item["ticker"] for item in picks.picked(plan(rows), picks.REPORT_ORDER)]
    momentum = [item["ticker"] for item in picks.picked(plan(rows), "20일 수익률 높은 순")]
    assert report == ["T0", "T1", "T2", "T3", "T4"] and momentum == ["T6", "T5", "T4", "T3", "T2"]
    assert picks.picked(plan(rows, candidates=[{"ticker": "X"}])) == [{"ticker": "X"}]


def test_the_backtest_buys_by_the_pick_and_fetches_bars_for_every_candidate():
    rows = [row("AAA", rank=2), row("BBB", rank=1)]
    day = "2026-10-01"
    p = {**plan(rows, candidates=[picks.plan_item(rows[0])]), "tradeDate": day}
    data = {ticker: {day: [1_790_000_000, 100, 101, 99, 100]} for ticker in ("AAA", "BBB")}
    first = {v.name: bt.simulate(v, [p], data, [day])[0]["trades"][0]["ticker"]
             for v in (bt.Variant("report", skip_setup=""), bt.Variant("group", skip_setup="", pick="그룹 순위 우선"))}
    assert first == {"report": "AAA", "group": "BBB"}
    assert bt.plan_tickers(p) == {"AAA", "BBB"}


def test_the_lower_group_first_order_reverses_only_the_group_rank():
    rows = [row("A", "돌파", rank=1), row("B", "돌파", rank=3), row("C", "돌파", rank=2)]
    assert [item["ticker"] for item in picks.picked(plan(rows), "그룹 순위 낮은 순")] == ["B", "C", "A"]
    assert [item["ticker"] for item in picks.picked(plan(rows), "그룹 순위 우선")] == ["A", "C", "B"]

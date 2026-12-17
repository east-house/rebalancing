from market_report_pipeline import swing_backtest as bt
from market_report_pipeline import swing_groups as groups
from market_report_pipeline import swing_selection as sel

DAYS = [f"2026-10-{day:02d}" for day in (1, 2, 5, 6, 7, 8, 9, 12)]


def bundle(day="2026-10-01"):
    return {"tradeDate": day,
            "sectors": [{"sector": "Utilities", "rank": 1}, {"sector": "Energy", "rank": 2}, {"sector": "Financials", "rank": 4}],
            "themes": [{"theme": "방산", "rank": 1, "proxy": "ITA"}],
            "tradeLevels": [{"ticker": "XLU", "role": "sector_etf", "group": "Utilities"},
                            {"ticker": "XLE", "role": "sector_etf", "group": "Energy"},
                            {"ticker": "AWK", "role": "sector_leader", "group": "Utilities"},
                            {"ticker": "ICE", "role": "sector_leader", "group": "Financials"},
                            {"ticker": "GD", "role": "theme_leader", "group": "방산"}]}


def series(closes):
    return {day: [index, 100.0, 200.0, 1.0, close] for index, (day, close) in enumerate(zip(DAYS, closes))}


def test_a_bundle_gives_every_group_its_rank_etf_and_leader():
    entry = groups.from_bundle(bundle())
    by_group = {row["group"]: row for row in entry["groups"]}
    assert by_group["Utilities"] == {"scope": "sector", "group": "Utilities", "rank": 1, "etf": "XLU"}
    assert by_group["Financials"]["etf"] is None and by_group["방산"]["etf"] == "ITA"
    assert {(row["ticker"], row["rank"]) for row in entry["leaders"]} == {("AWK", 1), ("ICE", 4), ("GD", 1)}
    assert groups.tickers([entry]) == {"XLU", "XLE", "ITA", "AWK", "ICE", "GD"}
    assert groups.from_bundle({"sectors": []}) is None


def test_every_input_ticker_is_fetched_and_finishes_like_a_candidate():
    entry = groups.from_bundle(bundle())
    plans = [{"tradeDate": "2026-10-01", "candidates": [{"ticker": "AAA"}], "research": {"universe": []}}]
    others = {4: [{"tradeDate": "2026-10-01", "candidates": [], "research": {"universe": [{"ticker": "BBB"}]}}]}
    every = bt.tickers_by_day(plans, others, [entry])
    assert [item["ticker"] for item in every[0]["candidates"]] == sorted({"AAA", "BBB", "XLU", "XLE", "ITA", "AWK", "ICE", "GD"})


def test_the_ranking_and_leader_sections_judge_each_period():
    spy = series([100] * 8)
    bars = {"SPY": spy, "XLU": series([105] * 8), "XLE": series([102] * 8), "ITA": series([101] * 8),
            "AWK": series([103] * 8), "GD": series([99] * 8), "ICE": series([100] * 8)}
    entries = [groups.from_bundle(bundle(day)) for day in DAYS[:2]]
    rows = sel.group_rows(entries, bars, DAYS)
    assert {(r["day"], r["rank"], round(r["excess"], 4)) for r in rows if r["scope"] == "sector"} == {
        (DAYS[0], 1, 0.05), (DAYS[0], 2, 0.02), (DAYS[1], 1, 0.05), (DAYS[1], 2, 0.02)}
    text = "\n".join(sel.ranking_section(rows, DAYS[5]))
    assert "| 검증기간 | 섹터 | +5.00% (2) | +2.00% (2) |" in text and "표본 부족(2일 < 20일)" in text
    # AWK +3% against XLU +5%, GD −1% against ITA +1%; ICE's group has no ETF.
    leaders = sel.leader_rows(entries, bars, DAYS)
    assert len(leaders) == 4 and {(r["rank"], round(r["gap"], 4)) for r in leaders} == {(1, -0.02)}
    assert sel.leader_verdict(-0.01, 0.4, 25) == "주도 종목이 그룹 ETF보다 못함"
    assert sel.leader_verdict(0.01, 0.6, 25) == "주도 종목이 그룹 ETF보다 나음"
    assert sel.ranking_verdict(0.01, 0.1, 25) == "순위가 맞음(상위 그룹이 나음)"
    assert sel.ranking_verdict(-0.01, -0.1, 25) == "순위가 반대로 작동"
    assert sel._spearman([(1, 0.03), (2, 0.02), (3, 0.01)]) == 1.0
    assert sel.pool_sections([], {}, [], bars, DAYS, DAYS[5])[-1].startswith("- 그룹 데이터(groups.json)가 없습니다")

import copy

import numpy as np
import pandas as pd

from market_report_pipeline.backfill_report_improvements import improve_bundle, label_rows, levels_with_published_phases, with_trade_candles, with_trade_date
from market_report_pipeline.us_market_report import _chart_phase

PROXIES = {"Information Technology": "XLK"}


def prices(ticker, days=120, last="2026-12-03", step=0.5):
    dates = pd.bdate_range(end=last, periods=days)
    close = 100 + np.arange(days) * step
    return pd.DataFrame({"ticker": ticker, "date": dates, "open": close, "high": close + 1, "low": close - 1, "close": close, "volume": 1e6})


PRICES = pd.concat([prices("AAA"), prices("XLK"), prices("THM", step=-0.2), prices("AAA", days=1, last="2026-12-04", step=0)])


def bundle():
    aaa = PRICES.loc[PRICES["ticker"].eq("AAA") & PRICES["date"].le("2026-12-03")]
    return {
        "displayDate": "2026-12-04", "marketDate": "2026-12-03",
        "sectors": [{"sector": "Information Technology", "leader": "Alpha (AAA)", "leader_phase": "하락 추세"},
                    {"sector": "Energy", "leader": "강세 종목 없음", "leader_phase": "해당 없음"}],
        "themes": [{"theme": "작은 테마", "proxy": "THM", "members_available": 5, "leader": "Alpha (AAA)", "leader_phase": "추세 진행"}],
        "risks": [{"name": "VIX", "ticker": "^VIX", "ma50_gap": 0.1, "ma200_gap": 0.1, "chart_phase": "과열 상승"},
                  {"name": "Gold", "ticker": "GC=F", "ma50_gap": 0.02, "ma200_gap": 0.05, "chart_phase": "추세 진행"}],
        "leaders": [{"scope": "sector", "group": "Information Technology", "ticker": "AAA", "chart_phase": _chart_phase(aaa)}],
    }


def test_labels_come_from_published_fields_only():
    original = bundle()
    frozen = copy.deepcopy(original)
    changed, previous = label_rows(original)
    assert original == frozen
    assert [row["leader_strength"] for row in changed["sectors"]] == ["약함", ""]
    assert changed["themes"][0]["leader_strength"] == "강함" and changed["themes"][0]["basket_reliability"] == "낮음"
    assert [row["chart_phase"] for row in changed["risks"]] == ["해당 없음", "상승 흐름"]
    assert previous["riskPhases"] == {"VIX": "과열 상승", "Gold": "추세 진행"}


def test_trade_levels_use_prices_up_to_the_market_date_when_phases_match():
    result, notes = improve_bundle(bundle(), PRICES, PROXIES)
    levels = {row["ticker"]: row for row in result["tradeLevels"]}
    assert set(levels) == {"AAA", "THM", "XLK"}
    assert levels["AAA"]["date"] == "2026-12-03"  # the 12-04 row is after the market date
    assert levels["THM"]["role"] == "theme_etf" and levels["XLK"]["role"] == "sector_etf"
    assert notes["tradeLevels"] == "3 rows"
    assert result["improvementRevision"]["added"] == ["risks", "sectors", "themes", "tradeLevels"]
    assert (result["displayDate"], result["marketDate"]) == ("2026-12-04", "2026-12-03")
    again, _ = improve_bundle(result, PRICES, PROXIES)
    assert again is result


def test_no_levels_when_a_recomputed_phase_differs_or_prices_are_missing():
    mismatch = bundle()
    mismatch["leaders"][0]["chart_phase"] = "다른 단계"
    result, notes = improve_bundle(mismatch, PRICES, PROXIES)
    assert "tradeLevels" not in result and notes["tradeLevels"].startswith("phase mismatch: AAA")
    result, notes = improve_bundle(bundle(), None, PROXIES)
    assert "tradeLevels" not in result and notes["tradeLevels"] == "no stored input prices"
    assert result["sectors"][0]["leader_strength"] == "약함"


def test_published_phases_label_the_levels_when_the_rule_changed():
    mismatch = bundle()
    mismatch["leaders"][0]["chart_phase"] = "상승 전환"
    mismatch["themes"][0]["proxy_phase"] = "추세 진행"
    first, _ = improve_bundle(mismatch, PRICES, PROXIES)  # labels only

    result, notes = levels_with_published_phases(first, PRICES, PROXIES)

    levels = {row["ticker"]: row for row in result["tradeLevels"]}
    assert levels["AAA"]["chart_phase"] == "상승 전환" and levels["THM"]["chart_phase"] == "추세 진행"
    assert levels["XLK"]["chart_phase"] == _chart_phase(PRICES.loc[PRICES["ticker"].eq("XLK")])  # no published phase
    kept = {row["ticker"] for row in result["improvementRevision"]["publishedPhasesKept"]}
    assert kept == {"AAA", "THM"}
    assert result["improvementRevision"]["added"] == ["risks", "sectors", "themes", "tradeLevels"]
    assert notes["tradeLevels"] == "3 rows, 2 published phases kept"
    again, _ = levels_with_published_phases(result, PRICES, PROXIES)
    assert again is result


def test_trade_date_comes_from_the_publishers_rule_only_when_missing():
    from market_report_pipeline.report_time import next_execution_date

    holiday = {**bundle(), "displayDate": "2026-11-26", "marketDate": "2026-11-25"}  # Thanksgiving in the US
    dated = with_trade_date(holiday)
    assert dated["tradeDate"] == next_execution_date("2026-11-26").strftime("%Y-%m-%d") == "2026-11-27"
    assert dated["improvementRevision"]["added"] == ["tradeDate"]
    assert (dated["displayDate"], dated["marketDate"]) == ("2026-11-26", "2026-11-25")
    weekday = with_trade_date(bundle())
    assert weekday["tradeDate"] == "2026-12-04"
    assert with_trade_date(weekday) is weekday


def test_candles_come_from_the_reports_own_prices_up_to_its_market_date():
    levelled, _ = improve_bundle(bundle(), PRICES, PROXIES)
    frozen = copy.deepcopy(levelled)

    result, note = with_trade_candles(levelled, PRICES)

    assert levelled == frozen
    assert note == "3 tickers"
    assert set(result["tradeCandles"]) == {"AAA", "THM", "XLK"}
    assert len(result["tradeCandles"]["AAA"]) == 60
    assert result["tradeCandles"]["AAA"][-1][0] == "2026-12-03"  # the 12-04 bar is after the market date
    assert "tradeCandles" in result["improvementRevision"]["added"]
    assert with_trade_candles(result, PRICES) == (result, "already present")
    assert with_trade_candles(levelled, None) == (levelled, "no stored input prices")
    assert with_trade_candles(bundle(), PRICES) == (bundle(), "no trade levels")


def test_market_phase_is_added_only_from_the_given_report_date_and_only_when_missing():
    from market_report_pipeline import market_phase as mp
    from market_report_pipeline.backfill_report_improvements import with_phase

    def make(bundle, prices):
        assert prices is None
        return {**bundle, "marketPhase": {"version": mp.PHASE_VERSION, "phase": "하락·완만", "backfilled": True}}

    old = {"displayDate": "2026-12-22", "marketDate": "2026-12-19"}
    new = {"displayDate": "2026-12-23", "marketDate": "2026-12-22"}
    assert with_phase(old, "2026-12-23", None, make) == (old, None)
    assert with_phase(new, None, None, make) == (new, None)
    result, note = with_phase(new, "2026-12-23", None, make)
    assert note == "하락·완만"
    assert result["marketPhase"]["phase"] == "하락·완만"
    assert result["marketDate"] == "2026-12-22" and result["displayDate"] == "2026-12-23"
    assert result["improvementRevision"]["added"] == ["marketPhase"]
    assert with_phase(result, "2026-12-23", None, make) == (result, "already present")
    assert with_phase(new, "2026-12-23", None, lambda bundle, prices: bundle) == (new, "prices not complete")
    # a phase of an older version (before the R3 warning) is replaced by the current rules' phase
    older = {**new, "marketPhase": {"version": mp.PHASE_VERSION - 1, "phase": "보합"}}
    replaced, note = with_phase(older, "2026-12-23", None, make)
    assert note == "하락·완만" and replaced["marketPhase"]["version"] == mp.PHASE_VERSION


def test_phase_backfill_reads_the_reports_stored_prices_and_downloads_only_what_they_lack(monkeypatch):
    from market_report_pipeline import phase_backfill

    asked = []
    monkeypatch.setattr(phase_backfill, "_download", lambda symbols: asked.append(sorted(symbols)) or pd.DataFrame(
        {"date": [pd.Timestamp("2026-12-22")], "ticker": ["SPY"], "close": [1.0]}))
    stored = pd.DataFrame({"date": ["2026-12-22", "2026-12-22"], "ticker": ["^GSPC", "XLK"], "close": [2.0, 3.0]})
    prices = phase_backfill._prices(["^GSPC", "SPY"], stored)
    assert asked == [["SPY"]]
    assert sorted(prices["ticker"]) == ["SPY", "^GSPC"]

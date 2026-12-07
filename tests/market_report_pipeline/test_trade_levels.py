"""Entry and stop levels measured for the trading report."""

from __future__ import annotations

import math

import numpy as np
import pandas as pd

from market_report_pipeline import trade_levels as levels


def frame(closes, ticker="AAA", spread=1.0):
    dates = pd.bdate_range("2026-06-01", periods=len(closes))
    close = pd.Series(closes, dtype="float64")
    return pd.DataFrame({"date": dates, "ticker": ticker, "close": close, "high": close + spread, "low": close - spread})


def test_levels_measure_averages_breakout_swing_low_and_atr():
    closes = list(np.linspace(100, 160, 80))
    result = levels.price_levels(frame(closes))

    assert math.isclose(result["close"], 160)
    assert math.isclose(result["ma20"], float(np.mean(closes[-20:])))
    assert math.isclose(result["ma50"], float(np.mean(closes[-50:])))
    assert math.isclose(result["prior_high_55"], closes[-2])  # prior closes only, as the chart phase
    assert math.isclose(result["swing_low_20"], closes[-20] - 1)
    # True range is the day's high-low (2.0), larger than high minus the previous close (1.76).
    assert math.isclose(result["atr14"], 2.0)
    assert math.isclose(result["atr_stop"], 160 - 2 * 2.0)


def test_true_range_uses_a_gap_from_the_previous_close():
    gapped = frame([100.0] * 59 + [110.0], spread=0.5)

    result = levels.price_levels(gapped)

    assert math.isclose(result["atr14"], (13 * 1.0 + 10.5) / 14)  # the gap day counts high - previous close


def test_short_history_gives_no_levels():
    result = levels.price_levels(frame(list(range(100, 140))))

    assert all(math.isnan(result[key]) for key in levels.MEASURED)


def test_targets_cover_leaders_and_etfs_once_each():
    prices = pd.concat([frame(list(np.linspace(50, 60, 60)), ticker) for ticker in ("NVDA", "SMH", "XLK", "XLU")])
    leaders = pd.DataFrame([{"scope": "sector", "group": "Information Technology", "ticker": "NVDA"},
                            {"scope": "theme", "group": "AI 반도체", "ticker": "NVDA"}])
    config = {"themes": {"AI 반도체": {"proxy": "SMH", "members": ["NVDA"]}},
              "sector_proxies": {"Information Technology": "XLK", "Utilities": "XLU", "Energy": "XLE"}}

    result = levels.build_trade_levels(prices, leaders, config, lambda f: f"phase@{len(f)}")

    assert result[["ticker", "role", "group"]].values.tolist() == [
        ["NVDA", "sector_leader", "Information Technology"],
        ["SMH", "theme_etf", "AI 반도체"],
        ["XLK", "sector_etf", "Information Technology"],
        ["XLU", "sector_etf", "Utilities"],
    ]  # XLE has no prices
    assert result["chart_phase"].eq("phase@60").all()
    assert list(result.columns) == levels.LEVEL_COLUMNS


def test_candles_keep_the_last_complete_bars_per_ticker():
    bars = pd.concat([frame(list(np.linspace(10, 20, 70)), "AAA"), frame([5.0, 6.0, 7.0], "BBB"), frame([1.0, 2.0], "ZZZ")])
    bars["open"] = bars["close"] - 0.5

    result = levels.build_trade_candles(bars, ["AAA", "BBB"], sessions=60)

    assert list(result.columns) == levels.CANDLE_COLUMNS
    assert set(result["ticker"]) == {"AAA", "BBB"}  # ZZZ was not asked for
    assert len(result[result["ticker"].eq("AAA")]) == 60
    assert result[result["ticker"].eq("AAA")]["date"].max() == bars[bars["ticker"].eq("AAA")]["date"].max()


def test_candles_by_ticker_is_compact_and_dated():
    rows = [{"ticker": "AAA", "date": pd.Timestamp("2026-12-04"), "open": 1.23456, "high": 2, "low": 1, "close": 1.5},
            {"ticker": "AAA", "date": "2026-12-05", "open": 1.5, "high": 2, "low": 1, "close": 1.75}]

    assert levels.candles_by_ticker(rows) == {"AAA": [["2026-12-04", 1.2346, 2.0, 1.0, 1.5], ["2026-12-05", 1.5, 2.0, 1.0, 1.75]]}

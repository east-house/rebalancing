from __future__ import annotations

import json
from pathlib import Path

import pandas as pd
import pytest
import market_report_pipeline.us_market_report as market_report

from market_report_pipeline.support import _apply_adjusted_ohlc, _retry_delay_seconds
from market_report_pipeline.us_market_report import (
    MarketRunSettings,
    SECTOR_DISPLAY_NAMES,
    _align_index_closes,
    _completed_price_rows,
    _event_latest_value,
    _expected_market_date,
    audit_ma50_breadth,
    archive_legacy_reports,
    build_macro_dashboard,
    classify_market_state,
    collect_context_prices,
)


def test_adjusted_ohlc_preserves_raw_quote_when_adjclose_is_missing() -> None:
    frame = pd.DataFrame(
        {
            "open": [100.0, 110.0],
            "high": [102.0, 112.0],
            "low": [99.0, 109.0],
            "close": [101.0, 111.0],
            "adj_close": [100.0, None],
        }
    )

    result = _apply_adjusted_ohlc(frame)

    assert result.loc[0, "close"] == 100.0
    assert result.loc[0, "open"] == 100.0 * (100.0 / 101.0)
    assert result.loc[1, ["open", "high", "low", "close"]].tolist() == [
        110.0,
        112.0,
        109.0,
        111.0,
    ]


def test_expected_market_date_uses_latest_completed_us_calendar_day() -> None:
    assert _expected_market_date(pd.Timestamp("2026-09-01")) == pd.Timestamp("2026-08-31")
    assert _expected_market_date(pd.Timestamp("2026-09-05")) == pd.Timestamp("2026-09-04")
    assert _expected_market_date(pd.Timestamp("2026-09-07")) == pd.Timestamp("2026-09-04")
    assert _expected_market_date(pd.Timestamp("2026-09-08")) == pd.Timestamp("2026-09-04")
    assert _expected_market_date(pd.Timestamp("2026-04-04")) == pd.Timestamp("2026-04-02")


def test_retry_delay_honors_retry_after_and_jitter(monkeypatch) -> None:
    class Response:
        headers = {"Retry-After": "7"}

    class Error(Exception):
        response = Response()

    monkeypatch.setattr("market_report_pipeline.support.random.uniform", lambda _a, _b: 0.2)

    assert _retry_delay_seconds(Error(), 2) == 7.2


def test_completed_price_rows_removes_incomplete_yahoo_placeholder() -> None:
    frame = pd.DataFrame(
        [
            {
                "date": "2026-08-27",
                "open": 100.0,
                "high": 101.0,
                "low": 99.0,
                "close": 100.5,
                "volume": 1000,
            },
            {
                "date": "2026-08-28",
                "open": None,
                "high": None,
                "low": None,
                "close": None,
                "volume": 500,
            },
        ]
    )

    result = _completed_price_rows(frame)

    assert result["date"].tolist() == [pd.Timestamp("2026-08-27")]
    assert result["close"].tolist() == [100.5]


def test_context_price_collection_repairs_placeholder_cache(
    tmp_path: Path,
    monkeypatch,
) -> None:
    cache = tmp_path / "stocks"
    cache.mkdir()
    columns = [
        "date",
        "ticker",
        "provider_symbol",
        "open",
        "high",
        "low",
        "close",
        "volume",
    ]
    pd.DataFrame(
        [
            ["2026-08-27", "IVV", "IVV", 100.0, 101.0, 99.0, 100.5, 1000],
            ["2026-08-28", "IVV", "IVV", None, None, None, None, 500],
        ],
        columns=columns,
    ).to_parquet(cache / "IVV.parquet", index=False)
    request: dict[str, pd.Timestamp] = {}

    def fake_download(symbol, start, end_exclusive, *, timeout, max_retries, expected_latest, single_attempt):
        request["start"] = pd.Timestamp(start)
        request["end"] = pd.Timestamp(end_exclusive)
        return pd.DataFrame(
            [
                ["2026-08-28", symbol, symbol, 101.0, 102.0, 100.0, 101.5, 1100],
                ["2026-08-31", symbol, symbol, 102.0, 103.0, 101.0, 102.5, 1200],
            ],
            columns=columns,
        )

    monkeypatch.setattr(market_report, "STOCK_CACHE", cache)
    monkeypatch.setattr(market_report, "_download_yahoo_frame", fake_download)
    settings = MarketRunSettings(
        as_of=pd.Timestamp("2026-09-01"),
        history_start=pd.Timestamp("2026-08-01"),
        output_dir=tmp_path / "output",
        config_path=tmp_path / "config.yaml",
    )
    config = {
        "data": {
            "cache_overlap_days": 5,
            "request_timeout_seconds": 10,
            "max_retries": 1,
            "request_workers": 1,
        }
    }

    result, audit = collect_context_prices(["IVV"], settings, config)
    repaired = pd.read_parquet(cache / "IVV.parquet")

    assert request == {
        "start": pd.Timestamp("2026-08-22"),
        "end": pd.Timestamp("2026-09-01"),
    }
    assert result["date"].max() == pd.Timestamp("2026-08-31")
    assert repaired["date"].max() == pd.Timestamp("2026-08-31")
    assert repaired[["open", "high", "low", "close"]].notna().all().all()
    assert audit["end"] == pd.Timestamp("2026-08-31")


def test_context_price_collection_uses_cached_fallback_and_records_audit(
    tmp_path: Path,
    monkeypatch,
) -> None:
    cache = tmp_path / "stocks"
    cache.mkdir()
    columns = [
        "date",
        "ticker",
        "provider_symbol",
        "open",
        "high",
        "low",
        "close",
        "volume",
    ]
    for ticker, date in (("IVV", "2026-08-31"), ("STALE", "2026-08-28")):
        pd.DataFrame(
            [[date, ticker, ticker, 100.0, 101.0, 99.0, 100.5, 1000]],
            columns=columns,
        ).to_parquet(cache / f"{ticker}.parquet", index=False)

    def fake_download(symbol, start, end_exclusive, *, timeout, max_retries, expected_latest, single_attempt):
        raise RuntimeError(f"rate limited: {symbol}")

    monkeypatch.setattr(market_report, "STOCK_CACHE", cache)
    monkeypatch.setattr(market_report, "_download_yahoo_frame", fake_download)
    settings = MarketRunSettings(
        as_of=pd.Timestamp("2026-09-01"),
        history_start=pd.Timestamp("2026-08-01"),
        output_dir=tmp_path / "output",
        config_path=tmp_path / "config.yaml",
    )
    config = {
        "data": {
            "cache_overlap_days": 5,
            "request_timeout_seconds": 10,
            "max_retries": 1,
            "request_workers": 1,
            "minimum_fresh_symbols": 1,
        },
        "indices": {"S&P 500": "IVV"},
    }

    result, audit = collect_context_prices(["IVV", "STALE"], settings, config)

    assert set(result["ticker"]) == {"IVV", "STALE"}
    assert audit["fresh_symbols"] == 1
    assert audit["stale_cache_fallbacks"] == 1
    assert audit["stale_symbols"] == ["STALE"]
    saved = json.loads((settings.output_dir / "price_collection_audit.json").read_text())
    assert saved["failures"][0]["used_cached_data"] == "true"


def test_context_price_collection_rejects_stale_benchmark(
    tmp_path: Path,
    monkeypatch,
) -> None:
    cache = tmp_path / "stocks"
    cache.mkdir()
    columns = [
        "date",
        "ticker",
        "provider_symbol",
        "open",
        "high",
        "low",
        "close",
        "volume",
    ]
    pd.DataFrame(
        [["2026-08-28", "IVV", "IVV", 100.0, 101.0, 99.0, 100.5, 1000]],
        columns=columns,
    ).to_parquet(cache / "IVV.parquet", index=False)

    monkeypatch.setattr(market_report, "STOCK_CACHE", cache)
    monkeypatch.setattr(
        market_report,
        "_download_yahoo_frame",
        lambda *args, **kwargs: (_ for _ in ()).throw(RuntimeError("rate limited")),
    )
    settings = MarketRunSettings(
        as_of=pd.Timestamp("2026-09-01"),
        history_start=pd.Timestamp("2026-08-01"),
        output_dir=tmp_path / "output",
        config_path=tmp_path / "config.yaml",
    )
    config = {
        "data": {
            "cache_overlap_days": 5,
            "request_timeout_seconds": 10,
            "max_retries": 1,
            "request_workers": 1,
            "minimum_fresh_symbols": 1,
        },
        "indices": {"S&P 500": "IVV"},
    }

    with pytest.raises(RuntimeError, match="freshness validation failed"):
        collect_context_prices(["IVV"], settings, config)

    saved = json.loads((settings.output_dir / "price_collection_audit.json").read_text())
    assert saved["benchmark_is_fresh"] is False
    assert saved["fresh_symbols"] == 0


def test_main_writes_failure_diagnostics(
    tmp_path: Path,
    monkeypatch,
) -> None:
    config_path = tmp_path / "market-report.yaml"
    config_path.write_text('data:\n  history_start: "2024-01-01"\n', encoding="utf-8")
    output = tmp_path / "report"
    monkeypatch.setattr(
        market_report,
        "run_market_report",
        lambda _settings: (_ for _ in ()).throw(RuntimeError("provider unavailable")),
    )

    with pytest.raises(RuntimeError, match="provider unavailable"):
        market_report.main(
            [
                "run",
                "--as-of",
                "2026-09-04",
                "--config",
                str(config_path),
                "--output",
                str(output),
            ]
        )

    diagnostics = json.loads((output / "failure_diagnostics.json").read_text())
    assert diagnostics["exception_type"] == "RuntimeError"
    assert diagnostics["message"] == "provider unavailable"
    assert "RuntimeError: provider unavailable" in diagnostics["traceback"]


def test_index_chart_uses_one_timeline_and_preserves_missing_dates() -> None:
    dates = pd.date_range("2026-08-10", periods=4, freq="D")
    prices = pd.DataFrame(
        [
            *({"date": date, "ticker": "^GSPC", "close": 100 + position} for position, date in enumerate(dates)),
            {"date": dates[0], "ticker": "^NDX", "close": 200},
            {"date": dates[1], "ticker": "^NDX", "close": 202},
            {"date": dates[3], "ticker": "^NDX", "close": 206},
        ]
    )

    aligned = _align_index_closes(prices, ["^GSPC", "^NDX"], "^GSPC", periods=4)

    assert aligned.index.tolist() == dates.tolist()
    assert pd.isna(aligned.loc[dates[2], "^NDX"])
    assert aligned.loc[dates[3], "^NDX"] == 206


def test_ma50_breadth_audit_recomputes_raw_closes_and_reports_window() -> None:
    dates = pd.bdate_range("2026-08-10", periods=3)
    prices = pd.DataFrame(
        [
            *({"date": date, "ticker": "^GSPC", "close": 100 + position} for position, date in enumerate(dates)),
            *({"date": date, "ticker": "AAA", "close": value} for date, value in zip(dates, [10, 11, 13])),
            *({"date": date, "ticker": "BBB", "close": value} for date, value in zip(dates, [13, 12, 10])),
        ]
    )
    universe = pd.DataFrame(
        [
            {"ticker": "AAA", "sector": "Technology"},
            {"ticker": "BBB", "sector": "Utilities"},
        ]
    )
    sectors = pd.DataFrame(
        [
            {"sector": "Technology", "above_ma50_breadth": 1.0},
            {"sector": "Utilities", "above_ma50_breadth": 0.0},
        ]
    )

    result = audit_ma50_breadth(
        prices,
        universe,
        dates[-1],
        sectors,
        "^GSPC",
        periods=3,
    )

    assert result["window_start"] == dates[0]
    assert result["window_end"] == dates[-1]
    assert result["eligible_count"] == 2
    assert result["sector_max_abs_difference"] == 0
    assert result["passed"] is True


def test_stock_snapshots_exclude_symbols_stale_for_market_date() -> None:
    dates = pd.bdate_range("2026-06-26", periods=50)
    prices = pd.DataFrame(
        [
            *(
                {"date": date, "ticker": "AAA", "close": 100 + position, "volume": 1_000_000}
                for position, date in enumerate(dates)
            ),
            *(
                {"date": date, "ticker": "BBB", "close": 200 + position, "volume": 1_000_000}
                for position, date in enumerate(dates[:-1])
            ),
        ]
    )
    universe = pd.DataFrame(
        [
            {"ticker": "AAA", "name": "Current", "sector": "Technology", "industry": "Software"},
            {"ticker": "BBB", "name": "Stale", "sector": "Technology", "industry": "Hardware"},
        ]
    )

    result = market_report.build_stock_snapshots(prices, universe, market_date=dates[-1])

    assert result["ticker"].tolist() == ["AAA"]
    assert pd.Timestamp(result.iloc[0]["date"]).normalize() == dates[-1]


def test_market_state_detects_broad_advance() -> None:
    indices = pd.DataFrame(
        [
            {
                "name": "S&P 500",
                "date": pd.Timestamp("2026-08-14"),
                "return_1d": 0.002,
                "return_20d": 0.04,
                "ma200_gap": 0.10,
                "above_ma200": True,
            },
            {
                "name": "S&P 500 Equal Weight",
                "date": pd.Timestamp("2026-08-14"),
                "return_1d": 0.003,
                "return_20d": 0.035,
                "ma200_gap": 0.07,
                "above_ma200": True,
            },
        ]
    )
    stocks = pd.DataFrame(
        {
            "above_ma20": [True] * 7 + [False] * 3,
            "above_ma50": [True] * 6 + [False] * 4,
            "above_ma200": [True] * 7 + [False] * 3,
            "return_1d": [0.01] * 6 + [-0.01] * 4,
        }
    )
    risks = pd.DataFrame([{"name": "VIX", "close": 14.0}])

    result = classify_market_state(indices, stocks, risks)

    assert result["state"] == "상승 확산"
    assert result["risk_level"] == "낮음"
    assert result["breadth_above_ma50"] == 0.6


def test_macro_dashboard_drops_series_that_are_not_the_released_or_current_figure() -> None:
    dates = pd.date_range("2025-06-01", periods=15, freq="MS")
    frame = pd.DataFrame({"date": dates, "PPIACO": range(100, 115), "FEDFUNDS": [4.0] * 15})

    result = build_macro_dashboard(frame, pd.Timestamp("2026-08-14"))

    # PPIACO is not the final-demand PPI that is released; FEDFUNDS is a lagging monthly average.
    assert not result["series"].isin(["PPIACO", "FEDFUNDS"]).any()
    assert _event_latest_value("Producer Price Index", result) == "공식 일정 확인; 정형 실제값 매핑 없음"


def test_yield_spread_is_dated_by_its_older_yield_not_the_market_date() -> None:
    frame = pd.DataFrame(
        {
            "date": pd.to_datetime(["2026-11-24", "2026-11-25", "2026-11-27"]),
            "DGS10": [4.91, 4.85, 4.94],
            "DGS2": [4.63, 4.61, None],
        }
    )

    result = build_macro_dashboard(frame, pd.Timestamp("2026-11-27"))
    spread = result.loc[result["series"].eq("DGS10-DGS2")].iloc[0]

    assert pd.Timestamp(spread["observation_date"]) == pd.Timestamp("2026-11-25")


def test_sector_display_names_are_bilingual() -> None:
    assert SECTOR_DISPLAY_NAMES["Health Care"] == "건강관리 (Health Care)"
    assert len(SECTOR_DISPLAY_NAMES) == 11


def test_legacy_reports_move_to_old_locations(tmp_path: Path) -> None:
    latest = tmp_path / "LATEST_REPORT.md"
    latest.write_text("legacy", encoding="utf-8")
    dated = tmp_path / "2026-08-15"
    dated.mkdir()
    legacy_file = dated / "DAILY_REPORT.md"
    legacy_file.write_text("legacy daily", encoding="utf-8")

    result = archive_legacy_reports(tmp_path)

    assert result["moved_count"] == 2
    assert not latest.exists()
    assert (tmp_path / "LATEST_REPORT_old.md").read_text(encoding="utf-8") == "legacy"
    assert (dated / "_old" / "DAILY_REPORT.md").read_text(encoding="utf-8") == "legacy daily"


def test_rotation_history_records_the_market_state_one_and_five_sessions_earlier(monkeypatch) -> None:
    dates = pd.bdate_range("2026-11-20", periods=8)
    prices = pd.DataFrame({"date": dates, "ticker": "^GSPC", "close": range(100, 108)})
    seen: list[pd.Timestamp] = []

    def snapshots(historical_prices, universe):
        seen.append(pd.Timestamp(historical_prices["date"].max()))
        return pd.DataFrame()

    def state(indices, stocks, risks):
        return {"state": f"state@{seen[-1]:%m-%d}", "risk_level": "보통", "breadth_above_ma50": 0.5}

    groups = pd.DataFrame({"sector": ["X"], "theme": ["T"], "rank": [1], "sector_score": [1.0], "theme_score": [1.0]})
    monkeypatch.setattr(market_report, "build_stock_snapshots", snapshots)
    monkeypatch.setattr(market_report, "build_index_overview",
                        lambda p, c: (pd.DataFrame([{"name": "S&P 500"}]), pd.DataFrame()))
    monkeypatch.setattr(market_report, "build_sector_leadership", lambda s, b: (groups, None))
    monkeypatch.setattr(market_report, "build_theme_leadership", lambda p, u, b, c: (groups, None))
    monkeypatch.setattr(market_report, "classify_market_state", state)

    _, _, audit = market_report.enrich_rotation_history(
        prices, pd.DataFrame(), {"indices": {"S&P 500": "^GSPC"}}, dates[-1], groups, groups)

    # Same reference sessions as the rank changes: the previous session and five sessions back.
    assert audit["previous_states"]["1d"] == {"market_date": f"{dates[-2]:%Y-%m-%d}", "state": f"state@{dates[-2]:%m-%d}",
                                              "risk_level": "보통", "breadth_above_ma50": 0.5}
    assert audit["previous_states"]["5d"]["market_date"] == f"{dates[-6]:%Y-%m-%d}"

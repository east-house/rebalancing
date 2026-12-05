import copy
import json

import pandas as pd
import pytest

from market_report_pipeline import split_gap, support
from market_report_pipeline import us_market_report as market

# A session Yahoo leaves without OHLC through every retry (shape seen for TECH and AES on 2026-12-02).
EXPECTED = "2026-12-02"


class Response:
    def __init__(self, payload):
        self.payload = payload
        self.status_code = 200

    def raise_for_status(self):
        pass

    def json(self):
        return copy.deepcopy(self.payload)


def yahoo(day, close=100.0):
    quote = {key: [close] for key in support.PRICE_COLUMNS}
    return Response({"chart": {"result": [{
        "timestamp": [int(pd.Timestamp(f"{day}T14:30:00Z").timestamp())],
        "indicators": {"quote": [quote]},
    }]}})


def meritz(rows):
    return Response({"rsp_cd": "0000", "data": [
        {"date": pd.Timestamp(day).strftime("%Y%m%d"), "prpr": f"{close:.4f}", "oprc": f"{close:.4f}",
         "hprc": f"{close:.4f}", "lprc": f"{close:.4f}", "acml_vol": "1000"}
        for day, close in reversed(rows)
    ]})


def run(tmp_path, monkeypatch, meritz_rows, *, credentials=True, cache_day="2026-12-01"):
    cache = tmp_path / "cache"
    cache.mkdir()
    for ticker, day in [("IVV", EXPECTED), ("TECH", cache_day)]:
        if day:
            pd.DataFrame({"date": [pd.Timestamp(day)], "ticker": [ticker], "provider_symbol": [ticker],
                          "open": [100.0], "high": [100.0], "low": [100.0], "close": [100.0],
                          "volume": [1000.0]}).to_parquet(cache / f"{ticker}.parquet", index=False)
    meritz_calls = []

    def get(url, **kwargs):
        if "imeritz" in url:
            meritz_calls.append(kwargs["params"])
            return meritz(meritz_rows)
        return yahoo("2026-12-01")  # Yahoo never completes the expected session

    monkeypatch.setattr(support.requests, "get", get)
    monkeypatch.setattr(support.requests, "post", lambda *a, **kw: Response({"access_token": "t", "expires_in": 43200}))
    monkeypatch.setattr(support.time, "sleep", lambda *_: None)
    if credentials:
        monkeypatch.setenv("MERITZ_APP_KEY", "test-key")
        monkeypatch.setenv("MERITZ_APP_SECRET", "test-secret")
    split_gap._meritz_token.clear()
    monkeypatch.setattr(market, "STOCK_CACHE", cache)
    settings = market.MarketRunSettings(pd.Timestamp("2026-12-03"), pd.Timestamp("2026-11-01"), tmp_path / "out", tmp_path / "config")
    config = {"data": {"request_workers": 1, "request_timeout_seconds": 20, "max_retries": 2, "minimum_fresh_symbols": 2,
                       "cache_overlap_days": 10, "freshness_retry_delay_seconds": 0}, "indices": {"S&P 500": "IVV"}}
    return settings, config, meritz_calls, cache


def audit_of(settings):
    return json.loads((settings.output_dir / "price_collection_audit.json").read_text(encoding="utf-8"))


def test_meritz_fills_the_session_yahoo_never_completed(tmp_path, monkeypatch):
    settings, config, calls, cache = run(tmp_path, monkeypatch, [("2026-12-01", 100.5), (EXPECTED, 102.51)])
    before = (cache / "TECH.parquet").read_bytes()

    result, audit = market.collect_context_prices(["IVV", "TECH"], settings, config)

    tech = result.loc[result["ticker"].eq("TECH")].set_index("date")
    # Scaled to the existing close so the day return is Meritz's own: 102.51 / 100.5 = +2%.
    assert tech.loc[pd.Timestamp(EXPECTED), "close"] == pytest.approx(102.0)
    assert tech.loc[pd.Timestamp(EXPECTED), "provider_symbol"] == "TECH"
    assert audit["fresh_symbols"] == 2 and audit["failures"] == []
    assert audit["meritz_fills"] == {"TECH": [EXPECTED]}
    assert calls[0]["iscd"] == "TECH" and calls[0]["from"] == "20261201" and calls[0]["to"] == "20261202"
    # The Yahoo cache is left as Yahoo served it, so the next run asks Yahoo again.
    assert (cache / "TECH.parquet").read_bytes() == before


@pytest.mark.parametrize("rows, reason", [
    ([("2026-12-01", 12.5), (EXPECTED, 12.6)], "differs from the existing series"),  # split-like basis
    ([("2026-12-01", 100.0)], "does not cover"),                                       # Meritz also lags
])
def test_meritz_is_rejected_when_it_cannot_continue_the_series(tmp_path, monkeypatch, rows, reason):
    settings, config, _, _ = run(tmp_path, monkeypatch, rows)

    with pytest.raises(RuntimeError, match="freshness validation failed"):
        market.collect_context_prices(["IVV", "TECH"], settings, config)

    audit = audit_of(settings)
    assert audit["meritz_fills"] == {}
    assert reason in audit["meritz_misses"]["TECH"]
    assert audit["failures"][0]["ticker"] == "TECH"


def test_no_credentials_keeps_the_yahoo_only_result(tmp_path, monkeypatch):
    settings, config, calls, _ = run(tmp_path, monkeypatch, [(EXPECTED, 100.0)], credentials=False)

    with pytest.raises(RuntimeError, match="freshness validation failed"):
        market.collect_context_prices(["IVV", "TECH"], settings, config)

    assert calls == []
    assert audit_of(settings)["meritz_misses"] == {"TECH": "Meritz credentials are not set"}


def test_symbol_without_any_history_is_not_built_from_meritz_alone(tmp_path, monkeypatch):
    settings, config, calls, _ = run(tmp_path, monkeypatch, [(EXPECTED, 100.0)], cache_day=None)
    monkeypatch.setattr(support.requests, "get", lambda url, **kw: (_ for _ in ()).throw(ConnectionError("offline"))
                        if "TECH" in url else yahoo(EXPECTED))

    with pytest.raises(RuntimeError, match="freshness validation failed"):
        market.collect_context_prices(["IVV", "TECH"], settings, config)

    assert audit_of(settings)["meritz_misses"]["TECH"] == "no completed history to anchor Meritz prices"

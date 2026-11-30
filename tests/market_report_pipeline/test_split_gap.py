import copy

import pandas as pd
import pytest

from market_report_pipeline import split_gap, support

# SNDK 2026-11: Yahoo carried the 8:1 split (2026-11-20) and the rebased history but left
# every session after the split empty.
DAYS = ["2026-11-18", "2026-11-19", "2026-11-20", "2026-11-23", "2026-11-24", "2026-11-25"]
SPLIT_AT = int(pd.Timestamp("2026-11-20T14:30:00Z").timestamp())


def yahoo(closes, split=True):
    quote = {key: [] for key in support.PRICE_COLUMNS}
    for close in closes:
        for key in ("open", "high", "low", "close"):
            quote[key].append(close)
        quote["volume"].append(None if close is None else 100)
    result = {
        "timestamp": [int(pd.Timestamp(f"{day}T14:30:00Z").timestamp()) for day in DAYS],
        "indicators": {"quote": [quote], "adjclose": [{"adjclose": list(closes)}]},
    }
    if split:
        result["events"] = {"splits": {str(SPLIT_AT): {"date": SPLIT_AT, "numerator": 8.0, "denominator": 1.0}}}
    return Response({"chart": {"result": [result]}})


def nasdaq(rows):
    return Response({"data": {"tradesTable": {"rows": [
        {"date": pd.Timestamp(day).strftime("%m/%d/%Y"), "close": f"${close}", "open": f"${close}",
         "high": f"${close}", "low": f"${close}", "volume": "1,000"} for day, close in rows
    ]}}})


class Response:
    def __init__(self, payload):
        self.payload = payload

    def raise_for_status(self):
        pass

    def json(self):
        return copy.deepcopy(self.payload)


def install(monkeypatch, responses):
    queue = iter(responses)
    calls = []

    def get(url, **kwargs):
        calls.append(url)
        return next(queue)

    monkeypatch.setattr(support.requests, "get", get)
    monkeypatch.setattr(support.time, "sleep", lambda *_: None)
    monkeypatch.delenv("MERITZ_APP_KEY", raising=False)
    monkeypatch.delenv("MERITZ_APP_SECRET", raising=False)
    return calls


def with_meritz(monkeypatch):
    monkeypatch.setenv("MERITZ_APP_KEY", "test-key")
    monkeypatch.setenv("MERITZ_APP_SECRET", "test-secret")
    split_gap._meritz_token.clear()
    posts = []

    def post(url, **kwargs):
        posts.append(url)
        return Response({"access_token": "test-token", "expires_in": 43200})

    monkeypatch.setattr(support.requests, "post", post)
    return posts


def meritz(rows, code="0000"):
    return Response({"rsp_cd": code, "data": [
        {"date": pd.Timestamp(day).strftime("%Y%m%d"), "prpr": f"{close:.4f}", "oprc": f"{close:.4f}",
         "hprc": f"{close:.4f}", "lprc": f"{close:.4f}", "acml_vol": "1000", "dcpn_cnt": 4}
        for day, close in reversed(rows)  # newest first, as Meritz returns them
    ]})


def download():
    return support._download_yahoo_frame(
        "SNDK", pd.Timestamp("2026-11-18"), pd.Timestamp("2026-11-26"),
        timeout=20, max_retries=1, expected_latest=pd.Timestamp("2026-11-25"),
    )


EMPTY_AFTER_SPLIT = [97.03, 94.40, None, None, None, None]
NASDAQ_AFTER_SPLIT = [("2026-11-19", 94.395), ("2026-11-20", 79.24), ("2026-11-23", 87.71), ("2026-11-24", 77.95), ("2026-11-25", 73.61)]


def yahoo_window(rows):
    """Short-window Yahoo response: every requested session complete."""
    return Response({"chart": {"result": [{
        "timestamp": [int(pd.Timestamp(f"{day}T14:30:00Z").timestamp()) for day, _ in rows],
        "indicators": {"quote": [{"open": [c for _, c in rows], "high": [c for _, c in rows], "low": [c for _, c in rows],
                                  "close": [c for _, c in rows], "volume": [100] * len(rows)}],
                       "adjclose": [{"adjclose": [c for _, c in rows]}]},
    }]}})


STILL_EMPTY = yahoo(EMPTY_AFTER_SPLIT)  # the short window can also come back empty


def test_fills_empty_post_split_sessions_from_a_short_yahoo_window(monkeypatch):
    calls = install(monkeypatch, [yahoo(EMPTY_AFTER_SPLIT), yahoo_window(NASDAQ_AFTER_SPLIT)])
    result = download()
    assert result.set_index("date").loc[pd.Timestamp("2026-11-24"), "close"] == pytest.approx(77.95)
    assert result.attrs["split_gap_filled"] == ["2026-11-20", "2026-11-23", "2026-11-24", "2026-11-25"]
    assert "yahoo.com" in calls[1] and len(calls) == 2  # Nasdaq not needed.


def test_tries_the_other_yahoo_host_before_nasdaq(monkeypatch):
    calls = install(monkeypatch, [yahoo(EMPTY_AFTER_SPLIT), STILL_EMPTY, yahoo_window(NASDAQ_AFTER_SPLIT)])
    assert download().attrs["split_gap_filled"] == ["2026-11-20", "2026-11-23", "2026-11-24", "2026-11-25"]
    assert "query2" in calls[1] and "query1" in calls[2] and len(calls) == 3


def test_falls_back_to_nasdaq_when_the_short_window_is_empty(monkeypatch):
    calls = install(monkeypatch, [yahoo(EMPTY_AFTER_SPLIT), STILL_EMPTY, STILL_EMPTY, nasdaq(NASDAQ_AFTER_SPLIT)])
    result = download()
    assert result["date"].max() == pd.Timestamp("2026-11-25")
    assert result.set_index("date").loc[pd.Timestamp("2026-11-20"), "close"] == pytest.approx(79.24)
    assert result.attrs["split_gap_filled"] == ["2026-11-20", "2026-11-23", "2026-11-24", "2026-11-25"]
    assert "query1" in calls[2] and "nasdaq.com" in calls[3]


def test_refuses_nasdaq_rows_on_a_different_price_basis(monkeypatch):
    unadjusted = [(day, close * 8 if day == "2026-11-19" else close) for day, close in NASDAQ_AFTER_SPLIT]
    install(monkeypatch, [yahoo(EMPTY_AFTER_SPLIT), STILL_EMPTY, STILL_EMPTY, nasdaq(unadjusted)])
    with pytest.raises(RuntimeError, match="Price data not ready"):
        download()


def test_refuses_when_no_source_covers_every_gap_session(monkeypatch):
    install(monkeypatch, [yahoo(EMPTY_AFTER_SPLIT), yahoo_window(NASDAQ_AFTER_SPLIT[:-1]), yahoo_window(NASDAQ_AFTER_SPLIT[:-1]), nasdaq(NASDAQ_AFTER_SPLIT[:-1])])
    with pytest.raises(RuntimeError, match="Price data not ready"):
        download()


def test_without_a_split_event_the_gap_is_not_filled(monkeypatch):
    calls = install(monkeypatch, [yahoo(EMPTY_AFTER_SPLIT, split=False)])
    with pytest.raises(RuntimeError, match="Price data not ready"):
        download()
    assert len(calls) == 1  # No fallback request.


NASDAQ_LAGGING = nasdaq(NASDAQ_AFTER_SPLIT[:-1])  # the latest session not posted yet


def test_falls_back_to_meritz_when_yahoo_and_nasdaq_miss_a_session(monkeypatch):
    calls = install(monkeypatch, [yahoo(EMPTY_AFTER_SPLIT), STILL_EMPTY, STILL_EMPTY, NASDAQ_LAGGING, meritz(NASDAQ_AFTER_SPLIT)])
    posts = with_meritz(monkeypatch)
    result = download()
    assert result.set_index("date").loc[pd.Timestamp("2026-11-25"), "close"] == pytest.approx(73.61)
    assert result.attrs["split_gap_filled"] == ["2026-11-20", "2026-11-23", "2026-11-24", "2026-11-25"]
    assert "imeritz.com" in calls[4] and len(posts) == 1


def test_meritz_tries_the_next_exchange_when_one_has_no_rows(monkeypatch):
    calls = install(monkeypatch, [yahoo(EMPTY_AFTER_SPLIT), STILL_EMPTY, STILL_EMPTY, NASDAQ_LAGGING, meritz([]), meritz(NASDAQ_AFTER_SPLIT)])
    with_meritz(monkeypatch)
    assert download().attrs["split_gap_filled"] == ["2026-11-20", "2026-11-23", "2026-11-24", "2026-11-25"]
    assert len(calls) == 6


def test_meritz_error_code_leaves_the_gap_to_the_readiness_check(monkeypatch):
    install(monkeypatch, [yahoo(EMPTY_AFTER_SPLIT), STILL_EMPTY, STILL_EMPTY, NASDAQ_LAGGING, meritz([], code="0760")])
    with_meritz(monkeypatch)
    with pytest.raises(RuntimeError, match="Price data not ready"):
        download()


def test_meritz_is_not_called_without_credentials(monkeypatch):
    calls = install(monkeypatch, [yahoo(EMPTY_AFTER_SPLIT), STILL_EMPTY, STILL_EMPTY, NASDAQ_LAGGING])
    with pytest.raises(RuntimeError, match="Price data not ready"):
        download()
    assert not any("imeritz.com" in url for url in calls)

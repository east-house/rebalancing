import copy

import pandas as pd
import pytest

from market_report_pipeline import support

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
    return calls


def download():
    return support._download_yahoo_frame(
        "SNDK", pd.Timestamp("2026-11-18"), pd.Timestamp("2026-11-26"),
        timeout=20, max_retries=1, expected_latest=pd.Timestamp("2026-11-25"),
    )


EMPTY_AFTER_SPLIT = [97.03, 94.40, None, None, None, None]
NASDAQ_AFTER_SPLIT = [("2026-11-19", 94.395), ("2026-11-20", 79.24), ("2026-11-23", 87.71), ("2026-11-24", 77.95), ("2026-11-25", 73.61)]


def test_fills_empty_post_split_sessions_from_nasdaq(monkeypatch):
    calls = install(monkeypatch, [yahoo(EMPTY_AFTER_SPLIT), nasdaq(NASDAQ_AFTER_SPLIT)])
    result = download()
    assert result["date"].max() == pd.Timestamp("2026-11-25")
    assert result.set_index("date").loc[pd.Timestamp("2026-11-20"), "close"] == pytest.approx(79.24)
    assert result.attrs["split_gap_filled"] == ["2026-11-20", "2026-11-23", "2026-11-24", "2026-11-25"]
    assert "nasdaq.com" in calls[1]


def test_refuses_nasdaq_rows_on_a_different_price_basis(monkeypatch):
    unadjusted = [(day, close * 8 if day == "2026-11-19" else close) for day, close in NASDAQ_AFTER_SPLIT]
    install(monkeypatch, [yahoo(EMPTY_AFTER_SPLIT), nasdaq(unadjusted)])
    with pytest.raises(RuntimeError, match="Price data not ready"):
        download()


def test_refuses_when_nasdaq_misses_a_gap_session(monkeypatch):
    install(monkeypatch, [yahoo(EMPTY_AFTER_SPLIT), nasdaq(NASDAQ_AFTER_SPLIT[:-1])])
    with pytest.raises(RuntimeError, match="Price data not ready"):
        download()


def test_without_a_split_event_the_gap_is_not_filled(monkeypatch):
    calls = install(monkeypatch, [yahoo(EMPTY_AFTER_SPLIT, split=False)])
    with pytest.raises(RuntimeError, match="Price data not ready"):
        download()
    assert len(calls) == 1  # No fallback request.

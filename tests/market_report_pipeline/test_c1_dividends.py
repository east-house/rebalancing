import pandas as pd
import requests

from market_report_pipeline import c1_dividends


def _payload(*rows):
    events = {str(i): {"date": int(pd.Timestamp(f"{day} 14:30", tz="UTC").timestamp()), "amount": amount} for i, (day, amount) in enumerate(rows)}
    return {"chart": {"result": [{"events": {"dividends": events}}]}}


class _Response:
    def __init__(self, payload):
        self.payload = payload

    def raise_for_status(self):
        return None

    def json(self):
        return self.payload


def test_parses_ex_dates_in_order_and_skips_empty_amounts():
    rows = c1_dividends.parse_dividends(_payload(("2026-12-22", 0.319), ("2026-12-01", 0.297), ("2026-12-10", 0)))
    assert rows == [{"exDate": "2026-12-01", "amount": 0.297}, {"exDate": "2026-12-22", "amount": 0.319}]
    assert c1_dividends.parse_dividends({"chart": {"result": [{}]}}) == []


def test_one_failed_ticker_is_reported_and_the_rest_are_kept(monkeypatch):
    def get(url, **_):
        if "OKTA" in url:
            raise requests.ConnectionError("down")
        return _Response(_payload(("2026-12-22", 0.319)))

    monkeypatch.setattr(c1_dividends.requests, "get", get)
    dividends, failed = c1_dividends.load_dividends(["BIL", "OKTA"], "2026-12-01", "2026-12-24")
    assert dividends == {"BIL": [{"exDate": "2026-12-22", "amount": 0.319}]}
    assert list(failed) == ["OKTA"]


def test_held_since_lists_recent_holdings_from_their_first_session():
    account = {"days": [{"marketDate": "2026-12-01", "holdings": [{"ticker": "VLO"}]},
                        {"marketDate": "2026-12-02", "holdings": [{"ticker": "BIL"}]}]}
    assert c1_dividends.held_since(account) == ({"VLO", "BIL"}, "2026-12-01")
    assert c1_dividends.held_since({"days": []}) is None

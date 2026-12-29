"""Cash dividends of the stocks and ETFs the shared C1 account has held.

The account credits a dividend on the first report whose US session is on or after the ex-dividend
date (src/features/portfolio-report/dividends.ts). One that could not be read in time is credited on
the next report instead, so a failed download never stops the account or a report.
Ex-dates are the provider's own US session dates; nothing here chooses or converts a report date.
"""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from typing import Callable, Iterable

import pandas as pd
import requests

from .support import YAHOO_CHART_FALLBACK_URL, YAHOO_CHART_URL, yahoo_symbol

#: Account days looked back for holdings whose dividends may still be uncredited.
LOOKBACK_DAYS = 120
TIMEOUT_SECONDS = 20
#: {ticker: {"dividends": [{"exDate": "YYYY-MM-DD", "amount": dollars per share}], "closes": {session: traded close}}}
Dividends = dict[str, dict]
Loader = Callable[[Iterable[str], str, str], tuple[Dividends, dict[str, str]]]


def _day(seconds: float) -> str:
    return pd.Timestamp(seconds, unit="s", tz="UTC").strftime("%Y-%m-%d")


def parse_dividends(payload: dict) -> dict:
    """Dividends by ex-date, with the traded closes. The account compares its purchase price with the
    traded one: shares bought at a price already lowered by a dividend must not be credited with it too."""
    result = payload["chart"]["result"][0]
    events = (result.get("events") or {}).get("dividends") or {}
    prices = zip(result.get("timestamp") or [], ((result.get("indicators") or {}).get("quote") or [{}])[0].get("close") or [])
    rows = [{"exDate": _day(item["date"]), "amount": float(item["amount"])} for item in events.values() if float(item.get("amount") or 0) > 0]
    return {"dividends": sorted(rows, key=lambda row: row["exDate"]), "closes": {_day(stamp): float(close) for stamp, close in prices if close is not None}}


def _fetch(ticker: str, first: str, last: str) -> dict:
    params = {"period1": int(pd.Timestamp(first, tz="UTC").timestamp()),
              "period2": int((pd.Timestamp(last, tz="UTC") + pd.Timedelta(days=1)).timestamp()),
              "interval": "1d", "events": "div,splits"}
    error: Exception | None = None
    for endpoint in (YAHOO_CHART_URL, YAHOO_CHART_FALLBACK_URL):
        try:
            response = requests.get(endpoint.format(symbol=yahoo_symbol(ticker)), params=params, timeout=TIMEOUT_SECONDS,
                                    headers={"Accept": "application/json", "User-Agent": "rebalancing-market-report/1.0 data-pipeline"})
            response.raise_for_status()
            return parse_dividends(response.json())
        except (requests.RequestException, KeyError, IndexError, TypeError, ValueError) as caught:
            error = caught
    raise RuntimeError(f"{ticker} dividends unavailable: {type(error).__name__}")


def load_dividends(tickers: Iterable[str], first: str, last: str) -> tuple[Dividends, dict[str, str]]:
    """Dividends by ticker, and the tickers that could not be read with their reason."""
    def one(ticker: str):
        try:
            return ticker, _fetch(ticker, first, last), None
        except RuntimeError as error:
            return ticker, {}, str(error)

    with ThreadPoolExecutor(max_workers=4) as executor:
        rows = list(executor.map(one, sorted(set(tickers))))
    return {ticker: items for ticker, items, error in rows if not error}, {ticker: error for ticker, _, error in rows if error}


def held_since(account: dict) -> tuple[set[str], str] | None:
    """Tickers held or on order in the recent account days, and the account's first US session (their
    purchases may be older than the recent days)."""
    every = account.get("days") or []
    days = every[-LOOKBACK_DAYS:]
    if not days:
        return None
    tickers = {item["ticker"] for day in days for item in day.get("holdings") or []}
    tickers |= {item["ticker"] for item in (account.get("pending") or {}).get("names") or []}
    return (tickers, every[0]["marketDate"]) if tickers else None

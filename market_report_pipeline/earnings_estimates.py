"""Estimated earnings dates from the companies' own past filings with the SEC.

Used when the confirmed calendar (Nasdaq) does not answer. A US company files its results as Form 8-K
item 2.02, and most report in the same week of the quarter every year, so the date of the report 52
weeks earlier, moved by those 52 weeks, estimates the next one. The result is an estimate, is labelled
so wherever it is shown, and is never used for a trading decision.

Dates are the US dates in the filings. SEC data is public domain and free; the limit is ten requests
a second (https://www.sec.gov/os/accessing-edgar-data), kept by ``_Pace``.
"""

from __future__ import annotations

import json
import logging
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, Iterable, Mapping

import pandas as pd
import requests

LOGGER = logging.getLogger(__name__)

SUBMISSIONS_URL = "https://data.sec.gov/submissions/CIK{cik:010d}.json"
HEADERS = {"User-Agent": "market-report-batch/1.0", "Accept-Encoding": "gzip"}
RESULTS_ITEM = "2.02"
#: The same weekday 52 weeks later.
YEAR = pd.Timedelta(days=364)
#: A results filing this close before the estimated date means the quarter was already reported.
REPORTED_WITHIN = pd.Timedelta(days=21)
#: A filing followed by another this soon was a preliminary figure (deliveries, a conference), not the report.
PRELIMINARY_BEFORE = pd.Timedelta(days=45)
#: Days a company's filing dates are kept before they are read again.
CACHE_DAYS = 7
REQUESTS_PER_SECOND = 8
WORKERS = 6
TIMEOUT_SECONDS = 15
TIME_BUDGET_SECONDS = 180.0
#: Share of the companies that must be readable for the list to count as collected.
MINIMUM_READ = 0.9


class _Pace:
    """Spaces request starts evenly across threads."""

    def __init__(self, per_second: float) -> None:
        self._gap = 1 / per_second
        self._next = 0.0
        self._lock = threading.Lock()

    def wait(self) -> None:
        with self._lock:
            now = time.monotonic()
            start = max(now, self._next)
            self._next = start + self._gap
        time.sleep(max(0.0, start - now))


def _get(url: str) -> dict[str, Any]:
    response = requests.get(url, headers=HEADERS, timeout=TIMEOUT_SECONDS)
    response.raise_for_status()
    return response.json()


def results_dates(payload: Mapping[str, Any]) -> list[str]:
    """The sorted dates on which the company reported results."""
    recent = payload["filings"]["recent"]
    dates = {day or filed for form, items, day, filed in zip(recent["form"], recent["items"], recent["reportDate"], recent["filingDate"])
             if form == "8-K" and RESULTS_ITEM in items.split(",")}
    return sorted(dates)


def estimate_date(dates: Iterable[str], days: Iterable[pd.Timestamp]) -> pd.Timestamp | None:
    """The first of ``days`` exactly 52 weeks after a results date, unless that quarter is already reported."""
    filed = [pd.Timestamp(day) for day in dates]
    reports = {day for day in filed if not any(day < later <= day + PRELIMINARY_BEFORE for later in filed)}
    for day in sorted(pd.Timestamp(day).normalize() for day in days):
        if day - YEAR in reports and not any(day - REPORTED_WITHIN <= past < day for past in filed):
            return day
    return None


def _load_cache(path: Path) -> dict[str, dict[str, Any]]:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def company_filings(ciks: Mapping[str, str], today: pd.Timestamp, cache_path: Path) -> tuple[dict[str, dict[str, Any]], list[str]]:
    """(filings by symbol, symbols that could not be read). ``ciks`` maps each symbol to its SEC number."""
    wanted = {symbol: int(cik) for symbol, cik in sorted(ciks.items()) if str(cik).isdigit()}
    cached = _load_cache(cache_path)
    oldest = f"{today - pd.Timedelta(days=CACHE_DAYS):%Y-%m-%d}"
    known = {symbol: cached[symbol] for symbol in wanted if oldest < cached.get(symbol, {}).get("checked", "") <= f"{today:%Y-%m-%d}"}
    pace, deadline = _Pace(REQUESTS_PER_SECOND), time.monotonic() + TIME_BUDGET_SECONDS

    def one(symbol: str) -> tuple[str, dict[str, Any] | None]:
        pace.wait()
        if time.monotonic() >= deadline:
            return symbol, None
        try:
            return symbol, {"dates": results_dates(_get(SUBMISSIONS_URL.format(cik=wanted[symbol]))), "checked": f"{today:%Y-%m-%d}"}
        except (requests.RequestException, ValueError, KeyError, TypeError, AttributeError) as error:
            LOGGER.warning("%s filings unavailable: %s", symbol, type(error).__name__)
            return symbol, None

    with ThreadPoolExecutor(max_workers=WORKERS) as executor:
        read = dict(executor.map(one, [symbol for symbol in wanted if symbol not in known]))
    fresh = {symbol: value for symbol, value in read.items() if value}
    # A company that could not be read again keeps its last known dates.
    missing = sorted(symbol for symbol, value in read.items() if not value and symbol not in cached)
    filings = {**{symbol: cached[symbol] for symbol in read if symbol in cached}, **known, **fresh}
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    cache_path.write_text(json.dumps({**cached, **fresh}, ensure_ascii=False), encoding="utf-8")
    return filings, missing


def estimate_earnings(
    ciks: Mapping[str, str], today: pd.Timestamp, days: Iterable[pd.Timestamp], cache_path: Path
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Rows {report_date, symbol} expected on ``days``, and an audit entry. Never raises for provider errors."""
    audit: dict[str, Any] = {"provider": "SEC EDGAR 8-K item 2.02, 52 weeks earlier", "estimated": True}
    days = list(days)
    filings, missing = company_filings(ciks, today, cache_path)
    expected = {symbol: estimate_date(value["dates"], days) for symbol, value in filings.items()}
    rows = [{"report_date": day, "symbol": symbol} for symbol, day in expected.items() if day is not None]
    ok = bool(ciks) and len(filings) >= MINIMUM_READ * len(ciks)
    return rows, {**audit, "ok": ok, "companies": len(ciks), "read": len(filings), "unread": missing[:20]}

"""Inputs that must describe the same US session as the price data.

* Treasury yields: FRED's DGS10/DGS2 publish one to two business days late, so a report built
  after the close compared an older yield change with the session's stock moves. The U.S.
  Treasury publishes the same daily par yield curve (the source FRED republishes) on the day.
  Its values replace FRED's for the dates it covers; the observation date is kept as published,
  never shifted, so a missing session stays visibly older than the market date.
* Earnings: the next few US business days of scheduled reports for the symbols the report
  covers, from Nasdaq's public earnings calendar. Dates are the US calendar dates Nasdaq lists.
  When Nasdaq does not answer, dates estimated from SEC filings take its place (earnings_estimates.py),
  marked ``estimated``.

Both collectors fail soft: on a provider error they return an empty frame plus an audit entry,
and the report states that the input is missing instead of guessing.
"""

from __future__ import annotations

import logging
import time
from io import StringIO
from typing import Any, Iterable, Mapping

import numpy as np
import pandas as pd
import requests

from .earnings_estimates import estimate_earnings
from .report_time import market_calendar
from .support import MARKET_CACHE_ROOT

LOGGER = logging.getLogger(__name__)

# Yearly par yield curve file. Treasury moved it here in late 2026 (the old
# daily-treasury-rates.csv/{year}/all?type=daily_treasury_yield_curve address now returns 404);
# the columns and MM/DD/YYYY dates are unchanged.
TREASURY_YIELD_URL = (
    "https://home.treasury.gov/resource-center/data-chart-center/interest-rates/"
    "daily-treasury-rate-archives/par-yield-curve-rates-{year}.csv"
)
# Treasury column → the FRED series the rest of the pipeline already reads.
TREASURY_COLUMNS = {"10 Yr": "DGS10", "2 Yr": "DGS2"}
NASDAQ_EARNINGS_URL = "https://api.nasdaq.com/api/calendar/earnings"
# Public endpoints reject requests without a browser-like client string.
HTTP_HEADERS = {"User-Agent": "Mozilla/5.0 (market-report pipeline)", "Accept": "application/json, text/csv"}
EARNINGS_BUSINESS_DAYS = 5
EARNINGS_LIMIT = 15
#: Extra requests for the whole calendar, shared by its days, so an outage cannot stall the report.
EARNINGS_RETRIES = 2
EARNINGS_RETRY_WAIT = 3.0
EARNINGS_COLUMNS = ["report_date", "symbol", "name", "timing", "market_cap", "eps_forecast", "estimated"]
FILINGS_CACHE = MARKET_CACHE_ROOT / "sec_results_filings.json"
EARNINGS_TIMING = {
    "time-pre-market": "장 시작 전",
    "time-after-hours": "장 마감 후",
}


def collect_treasury_yields(
    market_date: pd.Timestamp, *, timeout: float = 30.0
) -> tuple[pd.DataFrame, dict[str, Any]]:
    """Daily 10-year and 2-year par yields up to the market date (inclusive)."""
    market_date = pd.Timestamp(market_date).normalize()
    years = sorted({market_date.year, (market_date - pd.Timedelta(days=14)).year})
    try:
        frame = fetch_treasury_history(years, timeout=timeout)
    except (requests.RequestException, ValueError, KeyError) as error:
        LOGGER.warning("Treasury yield curve unavailable: %s", error)
        return _empty_yields(), {"provider": "U.S. Treasury daily par yield curve", "ok": False, "error": str(error)}
    frame = frame.loc[frame["date"].le(market_date)].reset_index(drop=True)
    latest = frame["date"].max() if not frame.empty else pd.NaT
    return frame, {
        "provider": "U.S. Treasury daily par yield curve",
        "ok": not frame.empty,
        "latest": latest,
        "matches_market_date": bool(pd.notna(latest) and latest == market_date),
    }


def fetch_treasury_history(years: Iterable[int], *, timeout: float = 30.0) -> pd.DataFrame:
    """Daily 10-year and 2-year par yields for whole calendar years, oldest first. Raises on provider errors."""
    frames: list[pd.DataFrame] = []
    for year in sorted(set(years)):
        response = requests.get(
            TREASURY_YIELD_URL.format(year=year),
            headers=HTTP_HEADERS,
            timeout=timeout,
        )
        response.raise_for_status()
        frames.append(_parse_treasury_csv(response.text))
    if not frames:
        return _empty_yields()
    return pd.concat(frames, ignore_index=True).drop_duplicates("date").sort_values("date").reset_index(drop=True)


def _parse_treasury_csv(text: str) -> pd.DataFrame:
    raw = pd.read_csv(StringIO(text))
    missing = [column for column in ["Date", *TREASURY_COLUMNS] if column not in raw.columns]
    if missing:
        raise KeyError(f"Treasury CSV is missing columns: {missing}")
    frame = pd.DataFrame({"date": pd.to_datetime(raw["Date"], format="%m/%d/%Y")})
    for column, series in TREASURY_COLUMNS.items():
        frame[series] = pd.to_numeric(raw[column], errors="coerce")
    return frame


def _empty_yields() -> pd.DataFrame:
    return pd.DataFrame(columns=["date", *TREASURY_COLUMNS.values()])


def overlay_treasury_yields(fred: pd.DataFrame, treasury: pd.DataFrame) -> pd.DataFrame:
    """FRED history with Treasury's same-source yields taking precedence on the dates it covers."""
    if treasury.empty:
        return fred
    base = fred.copy()
    base["date"] = pd.to_datetime(base["date"])
    merged = base.merge(treasury, on="date", how="outer", suffixes=("", "_treasury"))
    for series in TREASURY_COLUMNS.values():
        override = f"{series}_treasury"
        if override not in merged.columns:
            continue
        current = merged[series] if series in merged.columns else pd.Series(np.nan, index=merged.index)
        merged[series] = merged[override].combine_first(current)
        merged = merged.drop(columns=override)
    return merged.sort_values("date").reset_index(drop=True)


def _market_cap(value: Any) -> float:
    text = str(value or "").replace("$", "").replace(",", "").strip()
    try:
        return float(text)
    except ValueError:
        return np.nan


def _earnings_rows(day: pd.Timestamp, timeout: float) -> list[dict[str, Any]]:
    response = requests.get(NASDAQ_EARNINGS_URL, params={"date": f"{day:%Y-%m-%d}"}, headers=HTTP_HEADERS, timeout=timeout)
    response.raise_for_status()
    return ((response.json() or {}).get("data") or {}).get("rows") or []


def collect_earnings_calendar(
    market_date: pd.Timestamp,
    symbols: Iterable[str],
    *,
    business_days: int = EARNINGS_BUSINESS_DAYS,
    limit: int = EARNINGS_LIMIT,
    timeout: float = 10.0,
) -> tuple[pd.DataFrame, dict[str, Any]]:
    """Scheduled reports for covered symbols over the next business days, largest companies first."""
    covered = {str(symbol).upper() for symbol in symbols}
    days = pd.bdate_range(pd.Timestamp(market_date).normalize() + pd.Timedelta(days=1), periods=business_days)
    rows: list[dict[str, Any]] = []
    failures: list[str] = []
    retries = EARNINGS_RETRIES
    for day in days:
        listed: list[dict[str, Any]] | None = None
        while listed is None:
            try:
                listed = _earnings_rows(day, timeout)
            except (requests.RequestException, ValueError) as error:
                if retries == 0:
                    failures.append(f"{day:%Y-%m-%d}: {error}")
                    break
                retries -= 1
                time.sleep(EARNINGS_RETRY_WAIT)
        if listed is None:
            if day == days[0]:
                break  # not answering at all: the other days would only wait for the same timeouts
            continue
        for item in listed:
            symbol = str(item.get("symbol") or "").upper()
            if symbol not in covered:
                continue
            rows.append(
                {
                    "report_date": day.normalize(),
                    "symbol": symbol,
                    "name": str(item.get("name") or symbol),
                    "timing": EARNINGS_TIMING.get(str(item.get("time") or ""), "시간 미정"),
                    "market_cap": _market_cap(item.get("marketCap")),
                    "eps_forecast": str(item.get("epsForecast") or ""),
                    "estimated": False,
                }
            )
    frame = pd.DataFrame(rows, columns=EARNINGS_COLUMNS)
    if not frame.empty:
        frame = frame.sort_values(["market_cap"], ascending=False).head(limit).sort_values(["report_date", "market_cap"], ascending=[True, False])
    audit = {
        "provider": "Nasdaq earnings calendar",
        "days": [f"{day:%Y-%m-%d}" for day in days],
        "rows": len(frame),
        "failures": failures,
        "ok": not failures or failures[0][:10] != f"{days[0]:%Y-%m-%d}",
    }
    if failures:
        LOGGER.warning("Earnings calendar incomplete: %s", failures)
    return frame.reset_index(drop=True), audit


def estimated_earnings_calendar(
    market_date: pd.Timestamp,
    companies: pd.DataFrame,
    sizes: Mapping[str, float],
    *,
    business_days: int = EARNINGS_BUSINESS_DAYS,
    limit: int = EARNINGS_LIMIT,
) -> tuple[pd.DataFrame, dict[str, Any]]:
    """The same table with estimated dates. ``companies`` has ticker, name and SEC number (cik);
    ``sizes`` ranks them (dollar volume), since the filings carry no market value."""
    today = pd.Timestamp(market_date).normalize()
    sessions = market_calendar(today.year)
    days = [day for day in pd.bdate_range(today + pd.Timedelta(days=1), periods=business_days) if sessions.is_session(day)]
    names = dict(zip(companies["ticker"].astype(str), companies["name"].astype(str)))
    rows, audit = estimate_earnings(dict(zip(companies["ticker"].astype(str), companies["cik"].astype(str))), today, days, FILINGS_CACHE)
    largest = sorted(rows, key=lambda row: -sizes.get(row["symbol"], 0.0))[:limit]
    ordered = sorted(largest, key=lambda row: (row["report_date"], -sizes.get(row["symbol"], 0.0)))
    frame = pd.DataFrame([{**row, "name": names.get(row["symbol"], row["symbol"]), "timing": "시간 미정", "market_cap": np.nan,
                           "eps_forecast": "", "estimated": True} for row in ordered], columns=EARNINGS_COLUMNS)
    return frame, {**audit, "days": [f"{day:%Y-%m-%d}" for day in days], "rows": len(frame)}

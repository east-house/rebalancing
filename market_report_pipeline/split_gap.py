"""Fill post-split price gaps that Yahoo leaves empty.

After a stock split Yahoo can publish the split event and rebase the history while leaving
the sessions after the split without OHLC for days (SNDK 8:1 on 2026-11-20 stalled every report
for a week). Those sessions are filled from, in order:

1. Yahoo again, asked only for the days from the last pre-split session (a short window came back
   complete while the long history request still had the post-split rows empty), then
2. Nasdaq's daily history (it can lag a session or two behind), then
3. Meritz Securities' overseas daily candles, split-adjusted (only when MERITZ_APP_KEY and
   MERITZ_APP_SECRET are set; read-only quote calls),

only when:

* the Yahoo response carries a split dated on or before the expected session,
* the empty sessions are on or after that split date, and
* the source covers every empty session and agrees with Yahoo's last completed close before
  the gap (same adjustment basis).

Nothing else changes: session dates still come from Yahoo's own rows and the expected-session
check that follows is unchanged, so a gap no source covers still fails the collection. The short
Yahoo window converts row timestamps exactly as the main download does.
"""

from __future__ import annotations

import logging
import os
import time
import uuid
from typing import Any

import pandas as pd
import requests

LOGGER = logging.getLogger(__name__)

NASDAQ_HISTORY_URL = "https://api.nasdaq.com/api/quote/{symbol}/historical"
# Both Yahoo hosts: they can serve different copies of the same chart (query2 was complete
# locally while it still had the post-split rows empty for the GitHub runner).
YAHOO_CHART_URLS = (
    "https://query2.finance.yahoo.com/v8/finance/chart/{symbol}",
    "https://query1.finance.yahoo.com/v8/finance/chart/{symbol}",
)
HEADERS = {"Accept": "application/json", "User-Agent": "rebalancing-market-report/1.0 data-pipeline"}
# Overlapping closes may differ by a dividend adjustment, never by a split ratio.
ANCHOR_TOLERANCE = 0.02
FILL_COLUMNS = ["open", "high", "low", "close", "volume"]

MERITZ_BASE_URL = "https://openapi.imeritz.com:9443"
# Nasdaq, NYSE Arca/American (sector ETFs), NYSE. A wrong exchange answers "0000" with no rows,
# so each is tried until one returns rows.
MERITZ_EXCHANGES = ("OQ", "AX", "NY")
MERITZ_OK_CODES = {"0000", "0001", "5820", "5822"}
_meritz_token: dict[str, Any] = {}


def _meritz_credentials() -> tuple[str, str] | None:
    key, secret = os.environ.get("MERITZ_APP_KEY", "").strip(), os.environ.get("MERITZ_APP_SECRET", "").strip()
    return (key, secret) if key and secret else None


def _meritz_access_token(key: str, secret: str, *, timeout: int) -> str:
    """Access token reused until shortly before it expires (Meritz asks not to issue one per call)."""

    if _meritz_token.get("key") == key and time.time() < _meritz_token.get("expires", 0):
        return _meritz_token["token"]
    response = requests.post(
        f"{MERITZ_BASE_URL}/oauth2/token",
        data={"grant_type": "client_credentials", "client_id": key, "client_secret": secret, "scope": "login"},
        headers={"content-type": "application/x-www-form-urlencoded"},
        timeout=timeout,
    )
    response.raise_for_status()
    body = response.json()
    _meritz_token.update(key=key, token=body["access_token"], expires=time.time() + int(body.get("expires_in", 43200)) - 60)
    return _meritz_token["token"]


def _mac_address() -> str:
    """Header the Meritz gateway requires on every request."""

    node = uuid.getnode()
    return "".join(f"{(node >> shift) & 0xFF:02X}" for shift in range(40, -1, -8))


def fetch_meritz_history(symbol: str, start: pd.Timestamp, end: pd.Timestamp, *, timeout: int) -> pd.DataFrame:
    """Split-adjusted daily OHLCV from Meritz between two US session dates (inclusive)."""

    credentials = _meritz_credentials()
    if credentials is None:
        return pd.DataFrame(columns=["date", *FILL_COLUMNS])
    headers = {"authorization": f"Bearer {_meritz_access_token(*credentials, timeout=timeout)}", "mac_address": _mac_address()}
    for exchange in MERITZ_EXCHANGES:
        response = requests.get(
            f"{MERITZ_BASE_URL}/market/v1/overseas/candles/days",
            params={"mrkt_div_code": "OV", "mrkt_cls_code": exchange, "iscd": symbol.upper(), "dely_rltm_cls_code": "1",
                    "mod_stpr_cls_code": "0", "from": f"{start:%Y%m%d}", "to": f"{end:%Y%m%d}"},
            headers=headers,
            timeout=timeout,
        )
        # The gateway reports every error as HTTP 500 with rsp_cd, so the body decides.
        body = response.json() or {}
        code = str(body.get("rsp_cd") or "")
        if code not in MERITZ_OK_CODES:
            raise RuntimeError(f"Meritz rsp_cd {code or 'missing'} (HTTP {response.status_code})")
        records = []
        for row in body.get("data") or []:
            date = pd.to_datetime(row.get("date"), format="%Y%m%d", errors="coerce")
            values = {"open": _number(row.get("oprc")), "high": _number(row.get("hprc")), "low": _number(row.get("lprc")),
                      "close": _number(row.get("prpr")), "volume": _number(row.get("acml_vol"))}
            if pd.isna(date) or any(values[column] is None for column in ("open", "high", "low", "close")):
                continue
            records.append({"date": date.normalize(), **values})
        if records:
            return pd.DataFrame(records, columns=["date", *FILL_COLUMNS])
    return pd.DataFrame(columns=["date", *FILL_COLUMNS])


def split_dates(payload: dict[str, Any]) -> list[pd.Timestamp]:
    """Split sessions in a Yahoo chart payload, converted like Yahoo's own row timestamps."""

    splits = ((payload.get("events") or {}).get("splits") or {}).values()
    dates = []
    for split in splits:
        try:
            stamp = int(split["date"])
        except (KeyError, TypeError, ValueError):
            continue
        dates.append(pd.Timestamp(stamp, unit="s", tz="UTC").tz_convert(None).normalize())
    return sorted(dates)


def _number(value: Any) -> float | None:
    text = str(value or "").replace("$", "").replace(",", "").strip()
    try:
        number = float(text)
    except ValueError:
        return None
    return number if number > 0 else None


def fetch_nasdaq_history(symbol: str, start: pd.Timestamp, end: pd.Timestamp, *, timeout: int) -> pd.DataFrame:
    """Daily OHLCV from Nasdaq between two calendar dates (inclusive)."""

    response = requests.get(
        NASDAQ_HISTORY_URL.format(symbol=symbol.upper()),
        params={"assetclass": "stocks", "fromdate": f"{start:%Y-%m-%d}", "todate": f"{end:%Y-%m-%d}", "limit": 60},
        headers=HEADERS,
        timeout=timeout,
    )
    response.raise_for_status()
    rows = (((response.json() or {}).get("data") or {}).get("tradesTable") or {}).get("rows") or []
    records = []
    for row in rows:
        date = pd.to_datetime(row.get("date"), format="%m/%d/%Y", errors="coerce")
        values = {column: _number(row.get(column)) for column in FILL_COLUMNS}
        if pd.isna(date) or any(values[column] is None for column in ("open", "high", "low", "close")):
            continue
        records.append({"date": date.normalize(), **values})
    return pd.DataFrame(records, columns=["date", *FILL_COLUMNS])


def fetch_yahoo_window(symbol: str, start: pd.Timestamp, end: pd.Timestamp, *, timeout: int, url: str = YAHOO_CHART_URLS[0]) -> pd.DataFrame:
    """Adjusted daily OHLCV from Yahoo for a short window (start and end inclusive)."""

    start_utc = pd.Timestamp(start).tz_localize("UTC")
    end_utc = (pd.Timestamp(end) + pd.Timedelta(days=1)).tz_localize("UTC")
    response = requests.get(
        url.format(symbol=symbol),
        params={"period1": int(start_utc.timestamp()), "period2": int(end_utc.timestamp()), "interval": "1d", "includeAdjustedClose": "true"},
        headers=HEADERS,
        timeout=timeout,
    )
    response.raise_for_status()
    payload = response.json()["chart"]["result"][0]
    quote = payload["indicators"]["quote"][0]
    frame = pd.DataFrame(
        {column: pd.to_numeric(pd.Series(quote.get(column) or [], dtype="float64"), errors="coerce") for column in FILL_COLUMNS}
    )
    # Same conversion as support._download_yahoo_frame.
    frame.insert(0, "date", pd.to_datetime(payload.get("timestamp") or [], unit="s", utc=True).tz_convert(None).normalize())
    adjusted = pd.Series((payload["indicators"].get("adjclose") or [{}])[0].get("adjclose") or [], dtype="float64").reindex(range(len(frame)))
    ratio = (adjusted / frame["close"]).where(adjusted.notna() & frame["close"].gt(0), 1.0).to_numpy()
    for column in ("open", "high", "low", "close"):
        frame[column] = frame[column] * ratio
    return frame.dropna(subset=["open", "high", "low", "close"]).reset_index(drop=True)


def _usable(source: str, fallback: pd.DataFrame, anchor: pd.Series, gap_dates: pd.Series, symbol: str) -> pd.DataFrame | None:
    by_date = fallback.drop_duplicates("date", keep="last").set_index("date")
    missing = sorted(f"{date:%Y-%m-%d}" for date in gap_dates if date not in by_date.index)
    if anchor["date"] not in by_date.index or missing:
        LOGGER.warning("%s split gap: %s does not cover %s", symbol, source, missing or ["pre-split anchor"])
        return None
    drift = by_date.at[anchor["date"], "close"] / float(anchor["close"]) - 1
    if abs(drift) > ANCHOR_TOLERANCE:
        LOGGER.warning("%s split gap: %s close differs from Yahoo by %.1f%% before the split; not used", symbol, source, drift * 100)
        return None
    return by_date


def fill_split_gap(
    frame: pd.DataFrame,
    payload: dict[str, Any],
    symbol: str,
    expected: pd.Timestamp,
    *,
    timeout: int,
    provider_symbol: str | None = None,
) -> tuple[pd.DataFrame, list[str]]:
    """Return the frame with empty post-split sessions filled, and the filled session dates."""

    splits = [date for date in split_dates(payload) if date <= expected]
    if not splits or frame.empty:
        return frame, []
    split_on = splits[-1]
    empty = frame["close"].isna() & frame["date"].ge(split_on) & frame["date"].le(expected)
    if not empty.any():
        return frame, []
    complete_before = frame.loc[frame["close"].notna() & frame["date"].lt(split_on)]
    if complete_before.empty:
        return frame, []
    anchor = complete_before.sort_values("date").iloc[-1]
    gap_dates = frame.loc[empty, "date"]
    yahoo_symbol = provider_symbol or symbol
    sources = [
        (f"Yahoo short window ({url.split('/')[2]})",
         lambda url=url: fetch_yahoo_window(yahoo_symbol, anchor["date"], gap_dates.max(), timeout=timeout, url=url))
        for url in YAHOO_CHART_URLS
    ]
    sources.append(("Nasdaq history", lambda: fetch_nasdaq_history(symbol, anchor["date"], gap_dates.max(), timeout=timeout)))
    if _meritz_credentials() is not None:
        sources.append(("Meritz daily candles", lambda: fetch_meritz_history(symbol, anchor["date"], gap_dates.max(), timeout=timeout)))
    by_date = None
    for source, fetch in sources:
        try:
            by_date = _usable(source, fetch(), anchor, gap_dates, symbol)
        except Exception as error:  # noqa: BLE001 - the unchanged readiness check reports the gap
            LOGGER.warning("%s split gap: %s unavailable (%s)", symbol, source, error)
        if by_date is not None:
            break
    if by_date is None:
        return frame, []
    result = frame.copy()
    for column in FILL_COLUMNS:
        result.loc[empty, column] = result.loc[empty, "date"].map(by_date[column]).to_numpy()
    filled = sorted(f"{date:%Y-%m-%d}" for date in gap_dates)
    LOGGER.warning("%s split on %s: filled empty Yahoo sessions %s from %s", symbol, f"{split_on:%Y-%m-%d}", filled, source)
    return result, filled

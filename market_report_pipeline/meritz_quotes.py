"""Read-only Meritz quote client for 5-minute candles (swing mock account).

Only quote paths (/market/...) can be called: ``market_get`` refuses any other path, so this
module can never reach orders (/trading/...), accounts (/accounts/...) or anything else tied to
the Meritz account behind the app key. The token is issued and reused by split_gap's helper.
"""

from __future__ import annotations

import time
from datetime import date, datetime, time as clock, timezone
from zoneinfo import ZoneInfo

import requests

from .split_gap import MERITZ_BASE_URL, _mac_address, _meritz_access_token, _meritz_credentials

KST = ZoneInfo("Asia/Seoul")
ALLOWED_PREFIX = "/market/"
MINUTES_PATH = "/market/v1/overseas/candles/minutes"
DAYS_PATH = "/market/v1/overseas/candles/days"
NEW_YORK = ZoneInfo("America/New_York")
SESSION_OPEN = clock(9, 30)
MAX_DAY_PAGES = 5
EXCHANGES = ("OQ", "NY", "AX")
OK_CODES = {"0000", "0001"}
# The daily path also answers 5820/5822 with usable rows (split_gap accepts the same codes).
DAY_OK_CODES = OK_CODES | {"5820", "5822"}
BAR_SECONDS = 300
MAX_PAGES = 8  # 40 bars a page: about 13 hours of 5-minute bars
_exchange_of: dict[str, str] = {}


class MeritzUnavailable(RuntimeError):
    """No usable Meritz answer (no credentials, an error code, or no bars on any exchange)."""


def market_get(path: str, params: dict, *, timeout: int = 20) -> dict:
    """GET a Meritz quote path. Any path outside /market/ is refused before a request is made."""

    if not path.startswith(ALLOWED_PREFIX) or ".." in path:
        raise PermissionError(f"Only Meritz quote paths are allowed, not {path!r}")
    credentials = _meritz_credentials()
    if credentials is None:
        raise MeritzUnavailable("Meritz credentials are not set")
    time.sleep(0.12)  # each API allows 10 calls per second
    response = requests.get(f"{MERITZ_BASE_URL}{path}", params=params, timeout=timeout,
                            headers={"authorization": f"Bearer {_meritz_access_token(*credentials, timeout=timeout)}",
                                     "mac_address": _mac_address()})
    try:
        return response.json() or {}
    except ValueError as error:
        raise MeritzUnavailable(f"Meritz HTTP {response.status_code}") from error


def _bar(row: dict) -> list | None:
    """Meritz rows carry the bar's end time in Korean time; bars here are keyed by their start (UTC).
    The sixth value is the bar's own volume (cntg_vol), None when missing."""

    try:
        end = datetime.strptime(f"{row['korea_date']}{row['korea_hour']}", "%Y%m%d%H%M%S").replace(tzinfo=KST)
        values = [float(row[key]) for key in ("oprc", "hprc", "lprc", "prpr")]
    except (KeyError, TypeError, ValueError):
        return None
    if min(values) <= 0:
        return None
    try:
        volume = int(float(row["cntg_vol"]))
    except (KeyError, TypeError, ValueError):
        volume = None
    return [int(end.astimezone(timezone.utc).timestamp()) - BAR_SECONDS, *values, volume]


def _pages(exchange: str, symbol: str, start: datetime) -> tuple[list[list], bool]:
    """Bars newest first until one starts before ``start``; returns the bars and whether ``start`` was reached."""

    bars: list[list] = []
    key = None
    for _ in range(MAX_PAGES):
        params = {"mrkt_div_code": "OV", "mrkt_cls_code": exchange, "iscd": symbol, "dely_rltm_cls_code": "0", "hour_cls_code": str(BAR_SECONDS)}
        if key:
            params.update(tr_cont="1", tr_cont_key=key)
        body = market_get(MINUTES_PATH, params)
        code = str(body.get("rsp_cd") or "")
        if code not in OK_CODES:
            raise MeritzUnavailable(f"Meritz rsp_cd {code or 'missing'}")
        page = [bar for bar in (_bar(row) for row in body.get("data") or []) if bar]
        bars.extend(page)
        if not page or min(bar[0] for bar in page) <= start.timestamp():
            return bars, True
        if body.get("tr_cont") != "1" or not body.get("tr_cont_key"):
            return bars, False
        key = body["tr_cont_key"]
    return bars, False


def fetch_minute_bars(symbol: str, start: datetime, end: datetime) -> tuple[list[list], bool]:
    """5-minute bars (extended hours included) between two instants, oldest first, and whether the
    pages reached back to ``start``. Raises MeritzUnavailable when no exchange answers with bars."""

    symbol = symbol.upper()
    exchanges = [_exchange_of[symbol]] if symbol in _exchange_of else list(EXCHANGES)
    for exchange in exchanges:
        bars, reached = _pages(exchange, symbol, start)
        if bars:
            _exchange_of[symbol] = exchange
            unique = {bar[0]: bar for bar in bars if start.timestamp() <= bar[0] <= end.timestamp()}
            return [unique[stamp] for stamp in sorted(unique)], reached
    raise MeritzUnavailable(f"Meritz has no 5-minute bars for {symbol}")


def _day_bar(row: dict) -> tuple[str, list] | None:
    """A Meritz daily row as (New York session date, [stamp, open, high, low, close]). The row's
    ``date`` is the US session date (as split_gap reads it); the stamp is that session's 09:30
    New York open, the same instant Yahoo's daily bars carry."""

    try:
        day = datetime.strptime(str(row["date"]), "%Y%m%d").date()
        values = [float(row[key]) for key in ("oprc", "hprc", "lprc", "prpr")]
    except (KeyError, TypeError, ValueError):
        return None
    if min(values) <= 0:
        return None
    stamp = int(datetime.combine(day, SESSION_OPEN, NEW_YORK).timestamp())
    return day.isoformat(), [stamp, *(round(value, 4) for value in values)]


def _day_pages(exchange: str, symbol: str, start: date, end: date) -> dict[str, list]:
    bars: dict[str, list] = {}
    key = None
    for _ in range(MAX_DAY_PAGES):
        params = {"mrkt_div_code": "OV", "mrkt_cls_code": exchange, "iscd": symbol, "dely_rltm_cls_code": "1",
                  "mod_stpr_cls_code": "0", "from": f"{start:%Y%m%d}", "to": f"{end:%Y%m%d}"}
        if key:
            params.update(tr_cont="1", tr_cont_key=key)
        body = market_get(DAYS_PATH, params)
        code = str(body.get("rsp_cd") or "")
        if code not in DAY_OK_CODES:
            raise MeritzUnavailable(f"Meritz rsp_cd {code or 'missing'}")
        page = dict(bar for bar in (_day_bar(row) for row in body.get("data") or []) if bar)
        bars.update(page)
        if not page or min(page) <= start.isoformat():
            return bars
        if body.get("tr_cont") != "1" or not body.get("tr_cont_key"):
            return bars
        key = body["tr_cont_key"]
    return bars


def fetch_daily_bars(symbol: str, start: date, end: date) -> dict[str, list]:
    """Split-adjusted daily bars keyed by New York session date between two dates (inclusive).
    Raises MeritzUnavailable when no exchange answers with bars."""

    symbol = symbol.upper()
    exchanges = [_exchange_of[symbol]] if symbol in _exchange_of else list(EXCHANGES)
    for exchange in exchanges:
        bars = _day_pages(exchange, symbol, start, end)
        if bars:
            _exchange_of[symbol] = exchange
            return {day: bars[day] for day in sorted(bars) if start.isoformat() <= day <= end.isoformat()}
    raise MeritzUnavailable(f"Meritz has no daily bars for {symbol}")

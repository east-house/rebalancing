"""Strategy-research data collected next to the swing mock account.

The account itself only needs the bars of what it holds. To improve the strategy later (other
entry times, other stops and targets, filters by market state), each closed session also gets one
research record with what the account did not need:

* the whole candidate universe of that day's trading report (not only the priority candidates the
  account buys), with raw trade levels, the report's market context, and what the account did
  with each candidate (bought, skipped and why, or not planned);
* 5-minute bars with volume (extended hours included) for every candidate of the last
  TRACK_SESSIONS collected sessions, so what happened after a candidacy can be followed whether or
  not the account bought it; also everything held or traded that day, the benchmarks and the VIX;
* the account's trades, positions and summary of that day, so a record stands on its own.

Meritz pages reach back only so far, so early pre-market bars can be missing, and the close run
comes before the post-market ends. Once a session's post-market is over (in practice the next
session's first run), Yahoo's extended-hours bars fill the bar times a record lacks and replace bars
that were still forming when it was collected; Meritz bars are otherwise kept.

Records are written under ``swing-research/sessions/{session}.json`` in the swing product and are
not served by the site. Nothing here changes the account, its dates or its schedule: the session
and its open and close come from swing_account (XNYS calendar), unchanged.
"""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Callable

from .swing_account import BAR_SECONDS, MAX_HOLD_SESSIONS, PREMARKET, BarLoader, iso, session_of

RESEARCH_PREFIX = "swing-research/sessions/"
SCHEMA_VERSION = 1
#: A candidate's bars are collected for this many collected sessions after its last candidacy.
TRACK_SESSIONS = MAX_HOLD_SESSIONS
#: Market benchmarks collected every session (S&P 500, Nasdaq 100, Russell 2000).
BENCHMARKS = ("SPY", "QQQ", "IWM")
VIX = "^VIX"
#: Post-market kept after the close, the same window as the account's session chart.
AFTER_CLOSE = timedelta(hours=4)

YahooLoader = Callable[[str, datetime, datetime], list]


def research_key(day: str) -> str:
    return f"{RESEARCH_PREFIX}{day}.json"


def tracking(previous: dict | None, candidates: list[str]) -> dict[str, int]:
    """Collected sessions left per ticker: earlier candidates count down, today's start over."""

    carried = {ticker: left - 1 for ticker, left in ((previous or {}).get("tracking") or {}).items() if left - 1 > 0}
    return {**carried, **{ticker: TRACK_SESSIONS for ticker in candidates}}


def _decisions(record: dict, trades: list[dict]) -> dict[str, dict]:
    """What the account did with each priority candidate of the session."""

    bought = {trade["ticker"] for trade in trades if trade["side"] == "BUY"}
    return {note["ticker"]: {"planned": True, "bought": note["ticker"] in bought, "skipped": note.get("skipped")}
            for note in record.get("candidates", [])}


def _error(error: Exception) -> str:
    return f"{type(error).__name__}: {error}"[:300]


def collect(day: str, plan: dict | None, account: dict, record: dict, previous: dict | None,
            bars: BarLoader, yahoo: YahooLoader, now: datetime) -> dict:
    """The research record of one closed session; per-ticker failures are kept in ``errors``."""

    session = session_of(day)
    research = (plan or {}).get("research") or {}
    trades = [trade for trade in account["trades"] if trade["date"] == day]
    decisions = _decisions(record, trades)
    unplanned = {"planned": False, "bought": False, "skipped": None}
    universe = [{**row, "account": decisions.get(row["ticker"], unplanned)} for row in research.get("universe", [])]
    track = tracking(previous, sorted({row["ticker"] for row in universe}))
    held = {position["ticker"] for position in account["positions"]} | {trade["ticker"] for trade in trades}
    tickers = sorted(set(track) | held | set(BENCHMARKS))

    start, end = session.open - PREMARKET, min(now, session.close + AFTER_CLOSE)
    series: dict[str, list] = {}
    errors: dict[str, str] = {}
    for ticker in tickers:
        try:
            series[ticker] = bars(ticker, start, end, session.open)
        except Exception as error:  # noqa: BLE001 - one ticker must not stop the others; kept in the record
            errors[ticker] = _error(error)
    sources = {ticker: source for ticker, source in getattr(bars, "used", {}).items() if ticker in series}
    try:
        series[VIX] = yahoo(VIX, session.open, session.close)
        sources[VIX] = "Yahoo"
    except Exception as error:  # noqa: BLE001 - kept in the record
        errors[VIX] = _error(error)

    return {
        "schemaVersion": SCHEMA_VERSION, "date": day, "collectedAt": iso(now.timestamp()),
        "session": {"open": iso(session.open.timestamp()), "close": iso(session.close.timestamp())},
        "planDate": (plan or {}).get("displayDate"), "marketDate": (plan or {}).get("marketDate"),
        "market": research.get("market"), "universe": universe, "tracking": track,
        "account": {"trades": trades, "positions": account["positions"], "summary": record.get("summary"),
                    "cash": account["cash"], "note": record.get("note")},
        "bars": {ticker: series[ticker] for ticker in sorted(series)},
        "sources": {ticker: sources[ticker] for ticker in sorted(sources)},
        "errors": errors,
    }


def fill_extended(record: dict, yahoo: YahooLoader, now: datetime) -> dict | None:
    """The record with Yahoo's extended-hours bars merged in, or None when it is already filled or
    the post-market is not over yet. If any ticker fails the record is saved without
    ``extendedFill`` and the next run tries again (merging is idempotent)."""

    if record.get("extendedFill"):
        return None
    session = session_of(record["date"])
    start, end = session.open - PREMARKET, session.close + AFTER_CLOSE
    if now < end:
        return None
    collected = datetime.fromisoformat(record["collectedAt"].replace("Z", "+00:00")).timestamp()
    bars: dict[str, list] = {}
    added: dict[str, int] = {}
    errors: dict[str, str] = {}
    for ticker, series in record["bars"].items():
        if ticker == VIX:
            bars[ticker] = series
            continue
        try:
            extra = yahoo(ticker, start, end)
        except Exception as error:  # noqa: BLE001 - retried by the next run
            bars[ticker], errors[ticker] = series, _error(error)
            continue
        # Bars still forming when the record was collected give way to Yahoo's finished ones.
        complete = [bar for bar in series if bar[0] + BAR_SECONDS <= collected]
        have = {bar[0] for bar in complete}
        # Yahoo appends an off-grid "last trade" point; only whole 5-minute bars are kept.
        new = [bar for bar in extra if bar[0] not in have and bar[0] % BAR_SECONDS == 0
               and start.timestamp() <= bar[0] < end.timestamp()]
        bars[ticker] = sorted([*complete, *new], key=lambda bar: bar[0])
        added[ticker] = len(new)
    merged = {key: value for key, value in record.items() if key != "extendedErrors"} | {"bars": bars}
    if errors:
        return {**merged, "extendedErrors": errors}
    return {**merged, "extendedFill": {"at": iso(now.timestamp()), "source": "Yahoo", "added": added}}


def fill_status(record: dict) -> str:
    if record.get("extendedFill"):
        return f"extended hours filled (+{sum(record['extendedFill']['added'].values())} bars)"
    return f"extended hours partly filled, {len(record.get('extendedErrors', {}))} errors (retried next run)"


def previous_record(existing: set[str], day: str, load: Callable[[str], dict | None]) -> dict | None:
    earlier = sorted(key for key in existing if key < research_key(day))
    return load(earlier[-1]) if earlier else None

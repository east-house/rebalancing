"""Rebuild the swing mock account under the current rules from its first session (user request, 2026-12-22).

Why: the account changed rules twice (size guide from 2026-12-09, no 돌파 buy in 하락 추세 from
2026-12-16), so its record mixed three rule sets. The user asked for the account to show the current
rules run over the same period instead.

How: every session the account has recorded is run again, oldest first, with the account's own
functions (``swing_account.open_session`` / ``close_session``) on that session's research record:
the plan is the same market report's (``load_plan``), the prices are the research record's 5-minute
bars (the bars the daily review replays), buys are at the first regular bar's open, and the exit
rules see every regular bar. The result replaces the account index, each session record and the
``account`` part of each research record (so the review's replay compares against the rebuilt
account). The earlier account stays readable in the release named by ``rebuilt.fromReleaseId``
(the store keeps every release and object).

Session dates are the account's own ``sessions`` and XNYS opens/closes from swing_account; no date is
converted and no schedule changes. The run refuses when a session has no research record or is not
settled yet.

  python -m market_report_pipeline.swing_rebuild --dry-run
"""

from __future__ import annotations

import argparse
import json
import logging
from datetime import datetime, timedelta
from typing import Callable

from . import swing_account as swing
from . import swing_backtest as bt
from . import swing_replay as replay
from .report_store import ReportStore
from .report_time import utc_now
from .swing_research import _decisions, research_key

LOGGER = logging.getLogger(__name__)
NOTE = "4국면 매매 규칙(경고일 규칙 포함)으로 계좌 시작일부터 다시 계산한 기록입니다."
#: The rebuild buys at the first bar's open: a run this soon after the open is not late.
OPEN_RUN = timedelta(minutes=1)
#: Settlement after the close, as for a session settled by a later run.
CLOSE_RUN = timedelta(minutes=30)
#: The rebuilt account must match the replay of the current rules on the same records this closely.
REPLAY_TOLERANCE = 0.0005


class RecordBars:
    """A BarLoader over one research record's saved bars (extended hours included where filled).

    A ticker the record has no bars for (an ETF of the four-phase plan that was not a report candidate that
    day) gets the session's regular 5-minute bars from Yahoo once; ``added`` keeps them for the record."""

    def __init__(self, record: dict, fetch: Callable = swing.fetch_bars):
        self.series = dict(record.get("bars") or {})
        self.used = dict(record.get("sources") or {})
        self.day = record.get("date")
        self.fetch = fetch
        self.added: dict[str, list[swing.Bar]] = {}

    def __call__(self, ticker: str, start: datetime, end: datetime, need: datetime) -> list[swing.Bar]:
        if ticker not in self.series and self.day:
            session = swing.session_of(self.day)
            self.series[ticker] = self.added[ticker] = self.fetch(ticker, session.open, session.close)
            self.used[ticker] = "Yahoo"
        return [bar for bar in self.series.get(ticker, []) if start.timestamp() <= bar[0] < end.timestamp()]


def rebuild_session(account: dict | None, day: str, plan: dict | None, research: dict, old: dict | None
                    ) -> tuple[dict, dict]:
    """One session under the current rules: the account after it and its session record."""

    session = swing.session_of(day)
    bars = RecordBars(research)
    account = account or swing.new_account(day)
    account = {**account, "sessions": [*account["sessions"], day]}
    opened = session.open + OPEN_RUN
    tickers = [item["ticker"] for item in (plan or {}).get("candidates", [])]
    account, record = swing.open_session(account, swing.empty_record(day), session, opened, plan,
                                         swing._bars_for(tickers, session, opened, bars))
    account, record = swing.close_session(account, record, session, session.close + CLOSE_RUN, bars)
    # The real run times stay when the session had runs; the note says how the trades were made.
    stages = (old or {}).get("stages") or record["stages"]
    note = " ".join(text for text in (record.get("note"), NOTE) if text)
    return account, {**record, "stages": stages, "note": note, "addedBars": bars.added}


def rebuilt_research(research: dict, account: dict, record: dict) -> dict:
    """The research record with the rebuilt account's trades, positions and decisions for that day."""

    day = research["date"]
    trades = [trade for trade in account["trades"] if trade["date"] == day]
    decisions = _decisions(record, trades)
    unplanned = {"planned": False, "bought": False, "skipped": None}
    universe = [{**row, "account": decisions.get(row["ticker"], unplanned)} for row in research.get("universe", [])]
    # Bars fetched for the rebuild (four-phase ETFs) stay with the record, so the daily review replays them.
    added = record.get("addedBars") or {}
    bars = {**(research.get("bars") or {}), **added}
    sources = {**(research.get("sources") or {}), **{ticker: "Yahoo" for ticker in added}}
    return {**research, "universe": universe, "bars": bars, "sources": sources,
            "account": {"trades": trades, "positions": account["positions"], "summary": record.get("summary"),
                        "cash": account["cash"], "note": record.get("note")}}


def rebuild(old: dict, records: dict[str, dict | None], research: dict[str, dict], plans: Callable[[str], dict | None]
            ) -> tuple[dict, dict[str, dict], dict[str, dict]]:
    """The rebuilt account, session records and research records for every session of ``old``."""

    days = sorted(old["sessions"])
    if missing := [day for day in days if day not in research]:
        raise SystemExit(f"research records missing for {', '.join(missing)}: run after they are collected")
    if unsettled := [day for day in days if not (records.get(day) or {}).get("closed")]:
        raise SystemExit(f"sessions not settled yet: {', '.join(unsettled)}; run outside market hours")
    account: dict | None = None
    sessions: dict[str, dict] = {}
    updated: dict[str, dict] = {}
    for day in days:
        account, record = rebuild_session(account, day, plans(day), research[day], records.get(day))
        updated[day] = rebuilt_research(research[day], account, record)
        sessions[day] = {key: value for key, value in record.items() if key != "addedBars"}
    return account, sessions, updated


def replay_gap(plans: Callable[[str], dict | None], research: dict[str, dict], account: dict) -> float:
    """The rebuilt account's return minus the replay of the current rules on the same records."""

    by_day = {day: plan for day in sorted(research) if (plan := plans(day)) is not None}
    _, curve, _ = replay.simulate(bt.CURRENT_RULES, by_day, [research[day] for day in sorted(research)])
    return (account["days"][-1]["equity"] - curve[-1][1]) / swing.INITIAL_CASH


def summary(old: dict, new: dict) -> dict:
    def stats(account: dict) -> dict:
        sells = [trade for trade in account["trades"] if trade["side"] == "SELL"]
        last = account["days"][-1] if account["days"] else {}
        return {"returnPct": round(last.get("returnRate", 0.0) * 100, 2), "equity": last.get("equity"),
                "buys": sum(trade["side"] == "BUY" for trade in account["trades"]), "sells": len(sells),
                "realizedPnl": round(sum(trade["realizedPnl"] for trade in sells), 2),
                "positions": [f"{item['ticker']} {item['shares']}" for item in account["positions"]]}

    return {"before": stats(old), "after": stats(new),
            "days": [{"date": day["date"], "equity": day["equity"], "buys": day["buys"], "sells": day["sells"]}
                     for day in new["days"]]}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Rebuild the swing account under the current rules from its first session.")
    parser.add_argument("--dry-run", action="store_true", help="print the result without publishing")
    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    now = utc_now()
    store = ReportStore.from_environment("swing")
    morning = ReportStore.from_environment("morning")
    old = store.load(swing.INDEX_KEY)
    if not old or not old.get("sessions"):
        raise SystemExit("no account to rebuild")
    records = {day: store.load(swing.session_key(day)) for day in old["sessions"]}
    research = {day: value for day in old["sessions"] if (value := store.load(research_key(day))) is not None}
    plans = swing._memo(lambda day: swing.load_plan(morning, day))
    account, sessions, updated = rebuild(old, records, research, plans)
    gap = replay_gap(plans, updated, account)
    print(json.dumps({**summary(old, account), "replayGapPct": round(gap * 100, 4)}, ensure_ascii=False, indent=2))
    if abs(gap) > REPLAY_TOLERANCE:
        raise SystemExit(f"the rebuilt account differs from the replay of the current rules by {gap * 100:+.3f}%p; nothing published")
    if args.dry_run:
        return 0
    rebuilt = {"at": now.isoformat(), "rules": bt.CURRENT_RULES.name, "fromReleaseId": store.manifest.get("releaseId"),
               "previousReturnRate": old["days"][-1]["returnRate"] if old.get("days") else None}
    for day, record in sessions.items():
        store.stage(swing.session_key(day), record)
    for day, record in updated.items():
        store.stage(research_key(day), record)
    store.stage(swing.INDEX_KEY, {**account, "rebuilt": rebuilt, "updatedAt": now.isoformat()})
    store.commit(job_date=max(sessions), details={"stage": "rebuild"})
    print(json.dumps({"status": "published", "sessions": len(sessions), "fromReleaseId": rebuilt["fromReleaseId"]}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

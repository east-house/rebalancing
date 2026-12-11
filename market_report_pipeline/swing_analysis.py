"""Read-only analysis of the swing strategy-research records (swing-research/sessions/*.json).

Replays every candidate of the trading report, bought or not, under the account's own rules and
under alternatives, so changes to the rules can be judged on the same data before the account
is touched:

* entry time: at the open (the account's rule) or 30 / 60 minutes later;
* stop: the report's stop (the account's rule) or entry − k × ATR14;
* candidates: the priority candidates the account buys vs. the rest of the universe;
* market state and setup of the report.

The replay follows swing_account: the entry bar itself is not checked, the stop wins when a bar
reaches both, half goes at the first take-profit point and the rest at the nearer of the second
point and the MDD point, a trailing exit at the highest close − 3 ATR after the first point, an
exit after 10 sessions without the first point and after 20 sessions at most. Each trade is one
unit with the account's fee on both sides; cash limits and slot counts are left out, so returns
are per trade, not the account's.

Nothing here writes to the account, the store or the site. Records are read from a local folder;
``--download`` copies them from R2 first (read only, through wrangler).

    uv run --with-requirements requirements-market-report.txt python -m market_report_pipeline.swing_analysis --download
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import shutil
import statistics
import subprocess
import tempfile
from dataclasses import asdict, dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Callable

import pandas as pd

from .report_time import market_calendar
from .swing_account import FEE_RATE, FIRST_TARGET_SESSIONS, MAX_HOLD_SESSIONS, PROJECT_ROOT, TRAIL_ATR
from .swing_research import RESEARCH_PREFIX

CACHE_DIR = PROJECT_ROOT / "data" / "cache" / "swing-research"
OUTPUT_DIR = PROJECT_ROOT / "data" / "results" / "swing-analysis"
#: Below this many finished trades a comparison is reported but flagged as too small to act on.
MIN_TRADES = 30
FORWARD_SESSIONS = (1, 5, 10)


@dataclass(frozen=True)
class Rules:
    name: str
    #: Minutes after the open; the entry is the open of the first bar starting at or after it.
    entry_delay: int = 0
    #: None: the report's stop; otherwise entry − stop_atr × ATR14.
    stop_atr: float | None = None
    #: With the report's stop: keep at least this many ATR between the entry and the stop.
    min_stop_atr: float | None = None
    #: Skip unless the first point is at least this many times the stop distance away from the entry.
    min_reward_risk: float | None = None


SCENARIOS = (
    # The account's rule (it also required the 1:1 below on 2026-12-10 only).
    Rules("기본 규칙"),
    Rules("30분 뒤 매수", entry_delay=30),
    Rules("60분 뒤 매수", entry_delay=60),
    Rules("손절 0.5 ATR", stop_atr=0.5),
    Rules("손절 1 ATR", stop_atr=1.0),
    Rules("손절 1.5 ATR", stop_atr=1.5),
    Rules("30분 뒤 + 손절 1 ATR", entry_delay=30, stop_atr=1.0),
    Rules("손절폭 최소 0.5 ATR", min_stop_atr=0.5),
    Rules("손절폭 최소 1 ATR", min_stop_atr=1.0),
    Rules("손익비 1:1 이상만 매수 (12/10에만 적용)", min_reward_risk=1.0),
)


@dataclass(frozen=True)
class Candidate:
    day: str
    ticker: str
    setup: str
    priority: bool
    bought: bool
    state: str
    risk: str
    stop: float
    atr: float
    target1: float
    target2: float
    mdd: float | None


@dataclass(frozen=True)
class Session:
    day: str
    open: float
    close: float
    bars: dict = field(default_factory=dict)

    def regular(self, ticker: str) -> list[list]:
        return [bar for bar in self.bars.get(ticker) or [] if self.open <= bar[0] < self.close]


@dataclass(frozen=True)
class Trade:
    scenario: str
    day: str
    ticker: str
    priority: bool
    bought: bool
    state: str
    setup: str
    entry: float
    stop: float
    stop_atr: float
    #: Net return on the cost (fees included); for an unfinished trade, marked at the last close.
    ret: float
    sessions: int
    finished: bool
    exits: str
    #: Worst low and best high against the entry while held.
    mae: float
    mfe: float


# --------------------------------------------------------------------------------------------
# Records


def _stamp(text: str) -> float:
    return datetime.fromisoformat(text.replace("Z", "+00:00")).timestamp()


def candidates(record: dict) -> list[Candidate]:
    """Universe rows with a usable plan (stop, two targets); others cannot be replayed."""

    market = record.get("market") or {}
    rows = []
    for row in record.get("universe") or []:
        plan = row.get("plan") or {}
        targets = plan.get("targets") or []
        if plan.get("stop") is None or plan.get("entry") is None or len(targets) < 2 or not targets[0].get("atr"):
            continue
        atr = (targets[0]["price"] - plan["entry"]) / targets[0]["atr"]
        if atr <= 0:
            continue
        decision = row.get("account") or {}
        rows.append(Candidate(
            day=record["date"], ticker=row["ticker"], setup=row.get("setup") or "-", priority=bool(row.get("priority")),
            bought=bool(decision.get("bought")), state=market.get("state") or "-", risk=market.get("risk") or "-",
            stop=plan["stop"], atr=atr, target1=targets[0]["price"], target2=targets[1]["price"],
            mdd=(row.get("mddTarget") or {}).get("price")))
    return rows


def timeline(records: list[dict]) -> list[Session | None]:
    """Every XNYS session from the first record to the last; None where a record is missing."""

    if not records:
        return []
    by_day = {record["date"]: record for record in records}
    first, last = min(by_day), max(by_day)
    calendar = market_calendar(int(first[:4]) + 1 if last[:4] != first[:4] else int(first[:4]))
    days = [day.date().isoformat() for day in calendar.sessions_in_range(pd.Timestamp(first), pd.Timestamp(last))]
    return [Session(day, _stamp(by_day[day]["session"]["open"]), _stamp(by_day[day]["session"]["close"]), by_day[day]["bars"])
            if day in by_day else None for day in days]


# --------------------------------------------------------------------------------------------
# Replay


class _Position:
    """One unit bought at ``entry``; sales add their proceeds net of fees."""

    def __init__(self, entry: float):
        self.entry, self.left, self.proceeds, self.exits = entry, 1.0, 0.0, []

    def sell(self, part: float, price: float, reason: str) -> None:
        self.proceeds += part * price * (1 - FEE_RATE)
        self.left -= part
        self.exits.append(reason)

    def ret(self, mark: float) -> float:
        return (self.proceeds + self.left * mark * (1 - FEE_RATE)) / (self.entry * (1 + FEE_RATE)) - 1


def _final_target(c: Candidate) -> tuple[float, str]:
    options = [(c.target2, "2차 익절")]
    if c.mdd and c.mdd > c.target1:
        options.append((c.mdd, "MDD 익절"))
    return min(options)


def _daily_exit(first_hit: bool, held: int, close: float, highest: float, atr: float) -> str | None:
    if first_hit and close <= highest - TRAIL_ATR * atr:
        return "추적 손절"
    if not first_hit and held >= FIRST_TARGET_SESSIONS:
        return f"{FIRST_TARGET_SESSIONS}일 1차 미도달"
    if held >= MAX_HOLD_SESSIONS:
        return f"{MAX_HOLD_SESSIONS}일 보유 한도"
    return None


def simulate(c: Candidate, rules: Rules, sessions: list[Session | None]) -> Trade | str:
    """The trade of one candidate from its own session on, or why there is none."""

    first = sessions[0] if sessions else None
    bars = first.regular(c.ticker) if first else []
    start = first.open + rules.entry_delay * 60 if first else 0
    index = next((i for i, bar in enumerate(bars) if bar[0] >= start), None)
    if index is None:
        return "봉 없음"
    entry = bars[index][1]
    stop = c.stop if rules.stop_atr is None else entry - rules.stop_atr * c.atr
    if rules.min_stop_atr is not None:
        stop = min(stop, entry - rules.min_stop_atr * c.atr)
    if entry <= stop:
        return "매수가가 손절선 아래"
    if entry >= c.target1:
        return "매수가가 1차 익절가 위"
    if rules.min_reward_risk is not None and c.target1 - entry < rules.min_reward_risk * (entry - stop):
        return "1차 익절까지 거리가 손절폭보다 짧음"

    pos, first_hit, highest, held = _Position(entry), False, None, 0
    low = high = mark = entry
    final, label = _final_target(c)
    finished = False
    for number, session in enumerate(sessions):
        day_bars = (bars[index + 1:] if number == 0 else session.regular(c.ticker)) if session else []
        if session is None or (number and not day_bars):
            break  # data gap: the trade stays unfinished, marked at the last close
        for bar in day_bars:
            open_, bar_high, bar_low, close = bar[1:5]
            low, high, mark = min(low, bar_low), max(high, bar_high), close
            if bar_low <= stop:
                pos.sell(pos.left, min(stop, open_), "손절")
                break
            if not first_hit and bar_high >= c.target1:
                pos.sell(pos.left / 2, max(c.target1, open_), "1차 익절")
                first_hit = True
            if first_hit and bar_high >= final:
                pos.sell(pos.left, max(final, open_), label)
                break
        held += 1
        if pos.left <= 1e-9:
            finished = True
            break
        highest = max(mark, highest or mark)
        reason = _daily_exit(first_hit, held, mark, highest, c.atr)
        if reason:
            pos.sell(pos.left, mark, reason)
            finished = True
            break
    return Trade(scenario=rules.name, day=c.day, ticker=c.ticker, priority=c.priority, bought=c.bought, state=c.state,
                 setup=c.setup, entry=round(entry, 4), stop=round(stop, 4), stop_atr=round((entry - stop) / c.atr, 2),
                 ret=pos.ret(mark), sessions=held, finished=finished, exits="·".join(pos.exits) or "보유 중",
                 mae=low / entry - 1, mfe=high / entry - 1)


def replay(records: list[dict], scenarios: tuple[Rules, ...] = SCENARIOS) -> tuple[list[Trade], dict[str, int]]:
    """All trades of all scenarios, and how many candidates were skipped and why."""

    line = timeline(records)
    position = {session.day: i for i, session in enumerate(line) if session}
    trades, skipped = [], {}
    for record in sorted(records, key=lambda item: item["date"]):
        for c in candidates(record):
            for rules in scenarios:
                result = simulate(c, rules, line[position[c.day]:])
                if isinstance(result, str):
                    key = f"{rules.name}: {result}"
                    skipped[key] = skipped.get(key, 0) + 1
                else:
                    trades.append(result)
    return trades, skipped


def forward_returns(records: list[dict]) -> list[dict]:
    """Returns from the first session's open to the close 1/5/10 sessions on, whatever the rules do."""

    line = timeline(records)
    position = {session.day: i for i, session in enumerate(line) if session}
    rows = []
    for record in records:
        state = (record.get("market") or {}).get("state") or "-"
        for item in record.get("universe") or []:  # every candidate, with or without a trade plan
            later = line[position[record["date"]]:]
            first = later[0].regular(item["ticker"])
            if not first:
                continue
            row = {"day": record["date"], "ticker": item["ticker"], "priority": bool(item.get("priority")), "state": state}
            for n in FORWARD_SESSIONS:
                session = later[n - 1] if len(later) >= n else None
                bars = session.regular(item["ticker"]) if session else []
                row[f"r{n}"] = bars[-1][4] / first[0][1] - 1 if bars else None
            rows.append(row)
    return rows


def reconcile(records: list[dict], trades: list[Trade]) -> list[str]:
    """Where the replay of the account's own rule buys at another price than the account did."""

    baseline = {(t.day, t.ticker): t for t in trades if t.scenario == SCENARIOS[0].name}
    issues = []
    for record in records:
        for actual in (record.get("account") or {}).get("trades") or []:
            if actual["side"] != "BUY" or actual["date"] != record["date"]:
                continue
            replayed = baseline.get((actual["date"], actual["ticker"]))
            if replayed is None:
                issues.append(f"{actual['date']} {actual['ticker']}: 재현 거래 없음")
            elif abs(replayed.entry - actual["price"]) > 0.01:
                issues.append(f"{actual['date']} {actual['ticker']}: 매수가 계좌 {actual['price']} / 재현 {replayed.entry}")
    return issues


# --------------------------------------------------------------------------------------------
# Report


def summarize(trades: list[Trade]) -> dict:
    returns = [t.ret for t in trades]
    gains = sum(r for r in returns if r > 0)
    losses = -sum(r for r in returns if r < 0)
    return {
        "trades": len(trades), "finished": sum(t.finished for t in trades),
        "win": sum(r > 0 for r in returns) / len(returns) if returns else None,
        "mean": statistics.fmean(returns) if returns else None,
        "median": statistics.median(returns) if returns else None,
        "total": sum(returns),
        "pf": gains / losses if losses else None,
        "sessions": statistics.fmean(t.sessions for t in trades) if trades else None,
        "stopped_day1": sum(t.exits.startswith("손절") and t.sessions == 1 for t in trades),
        "stop_atr": statistics.fmean(t.stop_atr for t in trades) if trades else None,
    }


def _pct(value: float | None, sign: bool = True) -> str:
    return "—" if value is None else f"{value * 100:{'+' if sign else ''}.2f}%"


def _num(value: float | None, digits: int = 2) -> str:
    return "—" if value is None else f"{value:.{digits}f}"


def _table(title: str, groups: dict[str, list[Trade]]) -> list[str]:
    lines = [f"### {title}", "",
             "| 구분 | 거래 | 종료 | 승률 | 평균 | 중앙값 | 합계 | 손익비(PF) | 평균 보유일 | 당일 손절 | 손절폭(ATR) |",
             "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|"]
    for name, items in groups.items():
        s = summarize(items)
        small = " ⚠" if s["finished"] < MIN_TRADES else ""
        lines.append(f"| {name}{small} | {s['trades']} | {s['finished']} | {_pct(s['win'], False)} | {_pct(s['mean'])} | "
                     f"{_pct(s['median'])} | {_pct(s['total'])} | {_num(s['pf'])} | {_num(s['sessions'], 1)} | "
                     f"{s['stopped_day1']} | {_num(s['stop_atr'])} |")
    return [*lines, ""]


def _group(trades: list[Trade], key: Callable[[Trade], str]) -> dict[str, list[Trade]]:
    groups: dict[str, list[Trade]] = {}
    for trade in trades:
        groups.setdefault(key(trade), []).append(trade)
    return groups


def _forward_table(forward: list[dict]) -> list[str]:
    lines = ["### 6. 후보 지정 후 가격 흐름 (매매 규칙과 무관, 첫날 시가 대비 종가, 괄호는 표본 수)", "",
             "| 구분 | 후보 수 | " + " | ".join(f"{n}일 뒤 평균" for n in FORWARD_SESSIONS) + " |",
             "|---|---:|" + "---:|" * len(FORWARD_SESSIONS)]
    for name, rows in (("우선 후보", [r for r in forward if r["priority"]]), ("나머지 후보", [r for r in forward if not r["priority"]])):
        cells = []
        for n in FORWARD_SESSIONS:
            values = [r[f"r{n}"] for r in rows if r[f"r{n}"] is not None]
            cells.append(f"{_pct(statistics.fmean(values))} ({len(values)})" if values else "—")
        lines.append(f"| {name} | {len(rows)} | " + " | ".join(cells) + " |")
    return [*lines, ""]


def report(records: list[dict], trades: list[Trade], skipped: dict[str, int], forward: list[dict]) -> str:
    days = sorted(record["date"] for record in records)
    base = SCENARIOS[0].name
    baseline = [t for t in trades if t.scenario == base]
    lines = ["# 스윙 전략 분석", "",
             f"- 기간: {days[0]} ~ {days[-1]} ({len(days)}거래일 기록)",
             f"- 수익률은 거래 1건을 1단위로 본 순수익률(수수료 {FEE_RATE:.1%} 양방향 포함)입니다. 계좌 현금·종목 수 제한은 반영하지 않습니다.",
             "- 아직 끝나지 않은 거래는 마지막 종가로 평가합니다(‘종료’ 열이 끝난 거래 수).",
             f"- ⚠ 표시는 끝난 거래가 {MIN_TRADES}건 미만이라 판단 근거로 부족하다는 뜻입니다.", ""]
    lines += _table("1. 우선 후보(계좌가 사는 종목): 규칙별 비교", _group([t for t in trades if t.priority], lambda t: t.scenario))
    lines += _table("2. 후보 전체: 규칙별 비교", _group(trades, lambda t: t.scenario))
    lines += _table(f"3. 우선 후보 vs 나머지 ({base})", _group(baseline, lambda t: "우선 후보" if t.priority else "나머지 후보"))
    lines += _table(f"4. 시장 상태별 ({base}, 후보 전체)", _group(baseline, lambda t: t.state))
    lines += _table(f"5. 셋업별 ({base}, 후보 전체)", _group(baseline, lambda t: t.setup))
    lines += _forward_table(forward)

    exits = _group(baseline, lambda t: t.exits)
    lines += [f"### 7. 청산 사유 ({base}, 후보 전체)", "", "| 사유 | 건수 | 평균 |", "|---|---:|---:|"]
    lines += [f"| {name} | {len(items)} | {_pct(statistics.fmean(t.ret for t in items))} |"
              for name, items in sorted(exits.items(), key=lambda item: -len(item[1]))]
    lines.append("")

    issues = reconcile(records, trades)
    lines += ["### 8. 재현 점검", "",
              "기본 규칙 재현이 실제 계좌 매수가와 일치하는지 확인합니다. 불일치가 있으면 위 비교를 믿기 전에 원인을 먼저 봐야 합니다.", ""]
    lines += [f"- {issue}" for issue in issues] or ["- 모든 실제 매수가 재현과 일치합니다."]
    universe = sum(len(record.get("universe") or []) for record in records)
    planned = sum(len(candidates(record)) for record in records)
    if universe > planned:
        lines += ["", f"손절·목표가 계획이 없어 재현하지 못한 후보: {universe - planned}건 (1~5·7번에서 빠지고 6번 가격 흐름에는 포함)"]
    if skipped:
        lines += ["", "건너뛴 후보(규칙별):", *[f"- {name}: {count}건" for name, count in sorted(skipped.items())]]
    return "\n".join(lines) + "\n"


# --------------------------------------------------------------------------------------------
# Input and command line


def load_records(folder: Path) -> list[dict]:
    return sorted((json.loads(path.read_text(encoding="utf-8")) for path in folder.glob("*.json")), key=lambda r: r["date"])


def r2_reader(bucket: str) -> Callable[[str], bytes]:
    """A read-only R2 object getter: the S3 API when R2 credentials are set (GitHub Actions),
    otherwise wrangler with the local Cloudflare login."""

    if os.environ.get("R2_ACCESS_KEY_ID"):
        from .publish_market_report_web import _r2_client

        client = _r2_client()

        def read_s3(key: str) -> bytes:
            body = client.get_object(Bucket=bucket, Key=key)["Body"]
            try:
                return body.read()
            finally:
                body.close()

        return read_s3
    npx = shutil.which("npx") or shutil.which("npx.cmd")
    if npx is None:
        raise SystemExit("no R2 credentials and no npx (wrangler); pass --dir with downloaded files instead")

    def read_wrangler(key: str) -> bytes:
        with tempfile.TemporaryDirectory() as folder:
            target = Path(folder, "object")
            subprocess.run([npx, "wrangler", "r2", "object", "get", f"{bucket}/{key}", "--remote", "--file", str(target)],
                           check=True, capture_output=True, cwd=PROJECT_ROOT)
            return target.read_bytes()

    return read_wrangler


def mirror(folder: Path, read: Callable[[str], bytes], product: str, accept: Callable[[str], bool]) -> int:
    """Copy a product's published objects whose logical key passes ``accept`` into ``folder`` (by file
    name), skipping unchanged ones by their SHA-256. Read only. Returns the count copied."""

    folder.mkdir(parents=True, exist_ok=True)
    objects = json.loads(read(f"report-publications/{product}/current.json"))["objects"]
    copied = 0
    for logical, entry in sorted(objects.items()):
        if not accept(logical):
            continue
        target = folder / Path(logical).name
        digest = folder / f".{Path(logical).stem}.sha256"
        if target.exists() and digest.exists() and digest.read_text().strip() == entry["sha256"]:
            continue
        target.write_bytes(read(entry["key"]))
        digest.write_text(entry["sha256"])
        copied += 1
    return copied


def download(folder: Path, bucket: str) -> int:
    """Copy new or changed research records from R2 (read only). Returns the count copied."""

    return mirror(folder, r2_reader(bucket), "swing", lambda logical: logical.startswith(RESEARCH_PREFIX))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Compare swing rules on the collected research records (read only).")
    parser.add_argument("--dir", type=Path, default=CACHE_DIR, help="folder of research records")
    parser.add_argument("--download", action="store_true", help="copy new or changed records from R2 into --dir first")
    parser.add_argument("--bucket", default=os.environ.get("R2_BUCKET_NAME", "closeprice"))
    parser.add_argument("--out", type=Path, default=OUTPUT_DIR, help="folder for report.md and trades.csv")
    args = parser.parse_args(argv)

    if args.download:
        print(f"downloaded {download(args.dir, args.bucket)} records")
    records = load_records(args.dir) if args.dir.exists() else []
    if not records:
        raise SystemExit(f"no research records in {args.dir}")
    trades, skipped = replay(records)
    text = report(records, trades, skipped, forward_returns(records))
    args.out.mkdir(parents=True, exist_ok=True)
    (args.out / "report.md").write_text(text, encoding="utf-8")
    with (args.out / "trades.csv").open("w", newline="", encoding="utf-8-sig") as handle:
        writer = csv.DictWriter(handle, fieldnames=[name for name in Trade.__dataclass_fields__])
        writer.writeheader()
        writer.writerows(asdict(trade) for trade in trades)
    print(text)
    print(f"saved {args.out / 'report.md'} and {args.out / 'trades.csv'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

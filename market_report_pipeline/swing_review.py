"""Daily swing review for a GitHub issue: the account-level replay of the live records under every
rule set first (swing_replay), then the latest session's account activity, the per-trade replay
(swing_analysis) and the daily-bar backtest (swing_backtest). Read only; the workflow
.github/workflows/swing-review.yml posts the text. The session date is the research record's own
``date`` (the XNYS session); nothing is converted.

  python -m market_report_pipeline.swing_review --out body.md --title-out title.txt
"""

from __future__ import annotations

import argparse
import csv
import io
import os
from pathlib import Path

from .swing_analysis import CACHE_DIR, OUTPUT_DIR, load_records
from .swing_backtest import OUTPUT_DIR as BACKTEST_DIR
from .swing_replay import OUTPUT_DIR as REPLAY_DIR
from .swing_discovery import OUTPUT_DIR as DISCOVERY_DIR
from .swing_exits import OUTPUT_DIR as EXITS_DIR
from .swing_selection import OUTPUT_DIR as SELECTION_DIR

REVIEW_DIR = OUTPUT_DIR.parent / "swing-review"

TITLE_PREFIX = "스윙 복기"
#: The issue lists this many latest closed trades one by one; the groupings cover every one of them.
RECENT_LOTS = 30
TRADES_FILE = "account-trades.csv"
#: GitHub refuses an issue body over 65,536 characters; past this the full reports stay in the artifact only.
MAX_BODY = 60_000
TRUNCATED = "(본문이 길어 전체 보고서는 생략했습니다. 생성 실행의 artifact 'swing-review'에 모두 있습니다)"
NO_BACKTEST = "(백테스트 결과 없음: 이번 실행에서 일봉을 받지 못했거나 실패했습니다. 생성 실행의 로그를 보세요)"
NO_SELECTION = "## 종목 선정 평가\n\n(종목 선정 평가 결과 없음: 생성 실행의 로그를 보세요)"
NO_EXITS = "## 익절 방식 비교\n\n(익절 방식 비교 결과 없음: 생성 실행의 로그를 보세요)"
NO_DISCOVERY = "## 새 가설 찾기\n\n(새 가설 찾기 결과 없음: 생성 실행의 로그를 보세요)"
NO_REPLAY = "## 기록 재현\n\n(기록 재현 결과 없음: 매매 계획(plans.json)을 만들지 못했거나 재현이 실패했습니다. 생성 실행의 로그를 보세요)"


def title(record: dict) -> str:
    return f"{TITLE_PREFIX} {record['date']}"


def section(text: str, heading: str) -> str:
    """The block from the line starting with ``heading`` to the next heading of the same or a higher level."""

    lines = text.splitlines()
    start = next((i for i, line in enumerate(lines) if line.startswith(heading)), None)
    if start is None:
        return ""
    level = len(heading) - len(heading.lstrip("#"))
    end = next((i for i in range(start + 1, len(lines))
                if lines[i].startswith("#") and len(lines[i]) - len(lines[i].lstrip("#")) <= level), len(lines))
    return "\n".join(lines[start + 1:end]).strip()


def _money(value: float | None) -> str:
    return "—" if value is None else f"${value:,.2f}"


def _trade_row(trade: dict) -> str:
    side = "매수" if trade["side"] == "BUY" else "매도"
    pnl = "—" if trade["side"] == "BUY" else f"{trade['realizedPnl']:+,.2f}"
    return f"| {side} | {trade['ticker']} | {trade['shares']} | {trade['price']:,.2f} | {pnl} | {trade['reason']} |"


def session_summary(record: dict) -> list[str]:
    account = record.get("account") or {}
    summary = account.get("summary") or {}
    market = record.get("market") or {}
    rate = summary.get("returnRate")
    lines = [f"## 오늘 거래 ({record['date']} 세션)", "",
             f"- 총자산 {_money(summary.get('equity'))} (시작금 대비 {'—' if rate is None else f'{rate * 100:+.2f}%'}), "
             f"현금 {_money(summary.get('cash'))}, 보유 {summary.get('positions', '—')}종목",
             f"- 시장 상태 {market.get('state') or '—'}, 비중 ×{market.get('sizeMultiplier') or '—'}",
             "", "| 구분 | 종목 | 수량 | 가격 | 실현손익 | 사유 |", "|---|---|---:|---:|---:|---|"]
    trades = [trade for trade in account.get("trades") or [] if trade.get("date") == record["date"]]
    lines += [_trade_row(trade) for trade in trades] or ["| — | 거래 없음 | | | | |"]
    skipped = [f"{row['ticker']}({(row.get('account') or {}).get('skipped')})" for row in record.get("universe") or []
               if row.get("priority") and (row.get("account") or {}).get("skipped")]
    if skipped:
        lines += ["", f"- 사지 않은 우선 후보: {', '.join(skipped)}"]
    return lines


def _price(value: float | None) -> str:
    return "—" if value is None else f"{value:,.2f}"


def _rate(value: float | None) -> str:
    return "—" if value is None else f"{value * 100:+.2f}%"


def _trade_key(trade: dict) -> tuple:
    return (trade.get("id"),) if trade.get("id") else (trade.get("date"), trade.get("ticker"), trade.get("side"),
                                                         trade.get("shares"), trade.get("price"))


def _closed_row(lot: dict) -> str:
    sold = sum(exit_["shares"] for exit_ in lot["exits"])
    average = sum(exit_["shares"] * exit_["price"] for exit_ in lot["exits"]) / sold
    pnl = sum(exit_["realizedPnl"] for exit_ in lot["exits"])
    rate = pnl / lot["cost"] if lot.get("cost") else None
    reasons = ", ".join(dict.fromkeys(exit_["reason"] for exit_ in lot["exits"]))
    return (f"| {lot['ticker']} | {lot.get('setup') or '—'} | {lot.get('entryDate') or '기록 이전'} | {lot.get('state') or '—'} | "
            f"{_price(lot.get('entryPrice'))} | {lot['exits'][-1]['date']} | {average:,.2f} | {pnl:+,.2f} | {_rate(rate)} | {reasons} |")


def _sell(lot: dict, trade: dict, prior: dict, states: dict) -> dict:
    """``lot`` (or, when its buy predates the records, one rebuilt from the last recorded position) after ``trade``."""

    base = lot or {"ticker": trade["ticker"], "entryDate": prior.get("entryDate"), "state": states.get(prior.get("entryDate")),
                   "entryPrice": prior.get("entryPrice"), "shares": prior.get("shares", trade["shares"]),
                   "cost": prior.get("cost"), "exits": []}
    return {**base, "setup": base.get("setup") or prior.get("setup"), "shares": base["shares"] - trade["shares"],
            "exits": [*base["exits"], trade]}


def _lots(records: list[dict]) -> list[dict]:
    """Every closed buy-to-sell lot in the records' account trades, in the order it closed. One position per
    ticker is held at a time, so each sell belongs to the ticker's open lot. Session dates are the records' own."""

    states = {record["date"]: (record.get("market") or {}).get("state") for record in records}
    seen: set[tuple] = set()
    open_lots: dict[str, dict] = {}
    known: dict[str, dict] = {}
    closed: list[dict] = []
    for record in records:
        account = record.get("account") or {}
        setups = {row["ticker"]: row.get("setup") for row in record.get("universe") or [] if row.get("ticker")}
        for trade in account.get("trades") or []:
            key, ticker = _trade_key(trade), trade["ticker"]
            if key in seen:
                continue
            seen = seen | {key}
            if trade["side"] == "BUY":
                open_lots = {**open_lots, ticker: {"ticker": ticker, "setup": setups.get(ticker),
                                                   "entryDate": trade["date"], "state": states.get(trade["date"]),
                                                   "entryPrice": trade["price"], "shares": trade["shares"],
                                                   "cost": trade["shares"] * trade["price"] + trade.get("fee", 0.0), "exits": []}}
                continue
            lot = _sell(open_lots.get(ticker), trade, known.get(ticker) or {}, states)
            open_lots = {name: item for name, item in open_lots.items() if name != ticker}
            if lot["shares"] > 0:
                open_lots = {**open_lots, ticker: lot}
            else:
                closed = [*closed, lot]
        positions = {item["ticker"]: item for item in account.get("positions") or []}
        open_lots = {name: {**lot, "setup": lot.get("setup") or (positions.get(name) or {}).get("setup")}
                     for name, lot in open_lots.items()}
        known = {**known, **positions}
    return closed


def _open_row(item: dict, states: dict) -> str:
    last, cost = item.get("lastPrice"), item.get("cost")
    pnl = None if last is None or cost is None else item["shares"] * last - cost
    return (f"| {item['ticker']} | {item.get('setup') or '—'} | {item.get('entryDate') or '—'} | "
            f"{states.get(item.get('entryDate')) or '—'} | {_price(item.get('entryPrice'))} | {item['shares']} | "
            f"{_price(last)} | {'—' if pnl is None else f'{pnl:+,.2f}'} | {_rate(pnl / cost if pnl is not None and cost else None)} |")


def _pnl(lot: dict) -> float:
    return sum(exit_["realizedPnl"] for exit_ in lot["exits"])


def _groups(closed: list[dict], key) -> list[str]:
    """Count, wins and realized P&L of every closed lot, grouped by ``key`` (largest loss first)."""

    groups: dict[str, list[dict]] = {}
    for lot in closed:
        groups = {**groups, key(lot): [*groups.get(key(lot), []), lot]}
    rows = sorted(groups.items(), key=lambda item: sum(_pnl(lot) for lot in item[1]))
    return [f"| {name} | {len(lots)} | {sum(1 for lot in lots if _pnl(lot) > 0)} | {sum(_pnl(lot) for lot in lots):+,.2f} |"
            for name, lots in rows]


def _summary_tables(closed: list[dict], sizes: dict) -> list[str]:
    """The groupings the reviewer counts causes by, over every closed lot (none is left out as the list grows)."""

    lines = []
    for title, key in (("셋업", lambda lot: lot.get("setup") or "—"),
                       ("매수일 시장 상태", lambda lot: lot.get("state") or "—"),
                       ("마지막 청산 사유", lambda lot: lot["exits"][-1]["reason"]),
                       ("매수일 비중", lambda lot: "—" if sizes.get(lot.get("entryDate")) is None else f"×{sizes[lot['entryDate']]:g}")):
        lines += ["", f"| {title} | 건수 | 이익 | 실현손익 |", "|---|---:|---:|---:|", *_groups(closed, key)]
    return lines


def ledger(records: list[dict]) -> list[str]:
    """The account's closed trades across every recorded session, grouped in full and listed for the latest
    RECENT_LOTS (the whole list goes to account-trades.csv), and its open positions at the latest session."""

    closed = _lots(records)
    states = {record["date"]: (record.get("market") or {}).get("state") for record in records}
    sizes = {record["date"]: (record.get("market") or {}).get("sizeMultiplier") for record in records}
    positions = ((records[-1].get("account") or {}).get("positions") or []) if records else []
    pnls = [_pnl(lot) for lot in closed]
    recent = closed[-RECENT_LOTS:]
    lines = ["## 계좌 누적 거래 (기록된 모든 세션)", "",
             f"- 끝난 거래 {len(closed)}건: 이익 {sum(1 for pnl in pnls if pnl > 0)}건, 손실 {sum(1 for pnl in pnls if pnl <= 0)}건, "
             f"실현손익 합계 {sum(pnls):+,.2f}",
             "- 수익률은 수수료를 포함한 매수 금액 대비입니다. 일부만 판 거래는 다 팔린 뒤에 '끝난 거래'로 옮겨집니다.",
             "", "### 끝난 거래 묶음 (전체)", *(_summary_tables(closed, sizes) if closed else ["", "끝난 거래 없음"]),
             "", f"### 끝난 거래 (최근 {len(recent)}건" + (f", 전체 {len(closed)}건은 실행 결과 파일의 {TRADES_FILE}" if len(closed) > len(recent) else "") + ")", "",
             "| 종목 | 셋업 | 매수일 | 매수일 시장 상태 | 매수가 | 매도 완료일 | 평균 매도가 | 실현손익 | 수익률 | 청산 사유 |",
             "|---|---|---|---|---:|---|---:|---:|---:|---|"]
    lines += [_closed_row(lot) for lot in recent] or ["| — | 끝난 거래 없음 | | | | | | | | |"]
    lines += ["", "### 보유 중", "",
              "| 종목 | 셋업 | 매수일 | 매수일 시장 상태 | 매수가 | 수량 | 현재가 | 평가손익 | 수익률 |",
              "|---|---|---|---|---:|---:|---:|---:|---:|"]
    lines += [_open_row(item, states) for item in positions] or ["| — | 보유 없음 | | | | | | | |"]
    return lines


def body(record: dict, analysis: str, backtest: str, run_url: str | None, records: list[dict] | None = None,
         replay: str = "", selection: str = "", exits: str = "", discovery: str = "") -> str:
    # The record replay comes first: it judges every rule set on the data the account actually traded.
    # The stock-selection review follows the account's own trades: was the report's pick any good?
    # The search for new hypotheses in the live trades comes after the rules chosen in advance.
    head = [*([replay.strip(), ""] if replay.strip() else [NO_REPLAY, ""]),
            *session_summary(record), "", *([*ledger(records), ""] if records else []),
            exits.strip() or NO_EXITS, "", selection.strip() or NO_SELECTION, "", discovery.strip() or NO_DISCOVERY, "",
            "## 거래별 기록 재현 (5분 봉, 우선 후보, 현금·종목 수 제한 없음)", "", section(analysis, "### 1.") or "(결과 없음)", "",
            "## 백테스트 (일봉, 전체 기간)", "", section(backtest, "## 1.") or NO_BACKTEST, ""]
    details = ["<details><summary>실시간 기록 분석 전체</summary>", "", analysis.strip(), "", "</details>", "",
               "<details><summary>백테스트 전체</summary>", "", backtest.strip(), "", "</details>", ""]
    tail = ["규칙 변경은 이 결과를 근거로 별도 PR로만 제안하며, 병합 전에는 계좌에 반영되지 않습니다."]
    if run_url:
        tail += ["", f"생성 실행: {run_url} (데이터와 결과 파일은 이 실행의 artifact에 있습니다)"]
    text = "\n".join([*head, *details, *tail]) + "\n"
    if len(text) <= MAX_BODY:
        return text
    # Too long for an issue: the full reports go first (they are in the artifact), then the rest is cut.
    short = "\n".join([*head, TRUNCATED, "", *tail]) + "\n"
    if len(short) <= MAX_BODY:
        return short
    ending = "\n".join(["", TRUNCATED, "", *tail]) + "\n"
    return short[:MAX_BODY - len(ending)] + ending


def trades_csv(records: list[dict]) -> str:
    """Every closed lot of the account across all records, one row each (the issue lists only the latest)."""

    sizes = {record["date"]: (record.get("market") or {}).get("sizeMultiplier") for record in records}
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(["ticker", "setup", "entry_date", "entry_state", "entry_size", "entry_price", "cost",
                     "exit_date", "realized_pnl", "return", "exit_reasons"])
    for lot in _lots(records):
        pnl, cost = _pnl(lot), lot.get("cost")
        writer.writerow([lot["ticker"], lot.get("setup") or "", lot.get("entryDate") or "", lot.get("state") or "",
                         sizes.get(lot.get("entryDate")) or "", lot.get("entryPrice") or "", round(cost, 4) if cost else "",
                         lot["exits"][-1]["date"], round(pnl, 4), round(pnl / cost, 6) if cost else "",
                         " / ".join(exit_["reason"] for exit_ in lot["exits"])])
    return buffer.getvalue()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Compose the daily swing review issue (read only).")
    parser.add_argument("--records", type=Path, default=CACHE_DIR)
    parser.add_argument("--analysis", type=Path, default=OUTPUT_DIR / "report.md")
    parser.add_argument("--backtest", type=Path, default=BACKTEST_DIR / "report.md")
    parser.add_argument("--replay", type=Path, default=REPLAY_DIR / "report.md")
    parser.add_argument("--selection", type=Path, default=SELECTION_DIR / "report.md")
    parser.add_argument("--exits", type=Path, default=EXITS_DIR / "report.md")
    parser.add_argument("--discovery", type=Path, default=DISCOVERY_DIR / "report.md")
    parser.add_argument("--trades-out", type=Path, default=REVIEW_DIR / TRADES_FILE,
                        help="where to write every closed trade of the account (kept in the artifact)")
    parser.add_argument("--out", type=Path, required=True, help="where to write the issue body")
    parser.add_argument("--title-out", type=Path, required=True, help="where to write the issue title")
    args = parser.parse_args(argv)
    records = load_records(args.records) if args.records.exists() else []
    if not records:
        raise SystemExit(f"no research records in {args.records}")
    server, repo, run = (os.environ.get(name) for name in ("GITHUB_SERVER_URL", "GITHUB_REPOSITORY", "GITHUB_RUN_ID"))
    run_url = f"{server}/{repo}/actions/runs/{run}" if server and repo and run else None

    def read(path: Path) -> str:
        return path.read_text(encoding="utf-8") if path.exists() else ""

    args.out.write_text(body(records[-1], read(args.analysis), read(args.backtest), run_url, records=records,
                             replay=read(args.replay), selection=read(args.selection),
                             exits=read(args.exits), discovery=read(args.discovery)), encoding="utf-8")
    args.title_out.write_text(title(records[-1]), encoding="utf-8")
    args.trades_out.parent.mkdir(parents=True, exist_ok=True)
    args.trades_out.write_text(trades_csv(records), encoding="utf-8")
    print(title(records[-1]))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

"""Daily swing review for a GitHub issue: the latest session's account activity, the live-record
replay (swing_analysis) and the daily-bar backtest (swing_backtest). Read only; the workflow
.github/workflows/swing-review.yml posts the text. The session date is the research record's own
``date`` (the XNYS session); nothing is converted.

  python -m market_report_pipeline.swing_review --out body.md --title-out title.txt
"""

from __future__ import annotations

import argparse
import os
from pathlib import Path

from .swing_analysis import CACHE_DIR, OUTPUT_DIR, load_records
from .swing_backtest import OUTPUT_DIR as BACKTEST_DIR

TITLE_PREFIX = "스윙 복기"
NO_BACKTEST = "(백테스트 결과 없음: 이번 실행에서 일봉을 받지 못했거나 실패했습니다. 생성 실행의 로그를 보세요)"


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


def body(record: dict, analysis: str, backtest: str, run_url: str | None) -> str:
    lines = [*session_summary(record), "",
             "## 실시간 기록 재현 (5분 봉, 우선 후보)", "", section(analysis, "### 1.") or "(결과 없음)", "",
             "## 백테스트 (일봉)", "", section(backtest, "## 1.") or NO_BACKTEST, "",
             "<details><summary>실시간 기록 분석 전체</summary>", "", analysis.strip(), "", "</details>", "",
             "<details><summary>백테스트 전체</summary>", "", backtest.strip(), "", "</details>", "",
             "규칙 변경은 이 결과를 근거로 별도 PR로만 제안하며, 병합 전에는 계좌에 반영되지 않습니다."]
    if run_url:
        lines += ["", f"생성 실행: {run_url} (데이터와 결과 파일은 이 실행의 artifact에 있습니다)"]
    return "\n".join(lines) + "\n"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Compose the daily swing review issue (read only).")
    parser.add_argument("--records", type=Path, default=CACHE_DIR)
    parser.add_argument("--analysis", type=Path, default=OUTPUT_DIR / "report.md")
    parser.add_argument("--backtest", type=Path, default=BACKTEST_DIR / "report.md")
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

    args.out.write_text(body(records[-1], read(args.analysis), read(args.backtest), run_url), encoding="utf-8")
    args.title_out.write_text(title(records[-1]), encoding="utf-8")
    print(title(records[-1]))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

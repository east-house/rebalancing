/**
 * The I1 signal as the portfolio report shows it: the target holdings of the latest published I1
 * report, what entered or left since the report before it, and the next-ranked candidates. The
 * I1 rules themselves are not touched; dates are shown exactly as the I1 report states them.
 */
import type { PortfolioReportPayload } from "../../api/portfolioReport";

/** Candidates shown under the holdings. */
export const I1_CANDIDATES_SHOWN = 5;

/** Korean for the policy and state codes the I1 pipeline writes in English; other values pass through. */
const I1_TERMS: Record<string, string> = {
  "first KST weekday report of each month": "매월 첫 평일 리포트",
  "monthly signal, next US close": "월간 신호 · 다음 미국 종가 실행",
  monthly_rebalance: "월간 리밸런싱",
};
export const i1Term = (value: string): string => I1_TERMS[value] ?? value;

export interface I1Holding { ticker: string; name: string; sector: string; weight: number; rank: number | null }

export interface I1Signal {
  reportDate: string;
  signalDate: string;
  executionDate: string;
  stalePreview: boolean;
  marketState: string;
  ivvVs200: number | null;
  holdings: I1Holding[];
  /** Tickers held now but not in the previous report's selection, and the reverse; empty without a previous report. */
  added: string[];
  removed: string[];
  hasPrevious: boolean;
  candidates: Array<{ ticker: string; name: string; rank: number; score: number }>;
  reviewFrequency: string;
}

export function i1Signal(current: PortfolioReportPayload, previous?: PortfolioReportPayload | null): I1Signal {
  const tickers = current.selection.map((item) => item.ticker);
  const before = previous ? previous.selection.map((item) => item.ticker) : null;
  const held = new Set(tickers);
  return {
    reportDate: current.report_date_kst,
    signalDate: current.signal_market_date,
    executionDate: current.proposed_execution_date,
    stalePreview: current.stale_preview,
    marketState: i1Term(current.market.state),
    ivvVs200: Number.isFinite(current.market.ivv_vs_sma_200) ? current.market.ivv_vs_sma_200 : null,
    holdings: current.selection.map((item) => ({
      ticker: item.ticker, name: item.name, sector: item.sector, weight: item.weight, rank: item.ticker === "IVV" ? null : item.rank,
    })),
    added: before ? tickers.filter((ticker) => !before.includes(ticker)) : [],
    removed: before ? before.filter((ticker) => !held.has(ticker)) : [],
    hasPrevious: Boolean(before),
    candidates: [...current.candidates]
      .filter((item) => !held.has(item.ticker))
      .sort((a, b) => a.rank - b.rank)
      .slice(0, I1_CANDIDATES_SHOWN)
      .map((item) => ({ ticker: item.ticker, name: item.name, rank: item.rank, score: item.score })),
    reviewFrequency: i1Term(current.policy.review_frequency),
  };
}

/** "I1 보유" for the target holdings, "I1 후보 n위" for candidates within the hold rank. */
export function i1Marks(payload: PortfolioReportPayload | null | undefined): Map<string, string> {
  const marks = new Map<string, string>();
  if (!payload) return marks;
  for (const item of payload.candidates) {
    if (item.rank <= payload.policy.hold_rank) marks.set(item.ticker, `I1 후보 ${item.rank}위`);
  }
  for (const item of payload.selection) marks.set(item.ticker, "I1 보유");
  return marks;
}

/** The report before `reportDate` in the I1 index (dates compared as written). */
export function previousReportDate(reports: Array<{ reportDate: string }>, reportDate: string): string | null {
  const earlier = reports.map((item) => item.reportDate).filter((day) => day < reportDate).sort();
  return earlier.at(-1) ?? null;
}

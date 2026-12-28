/**
 * Checks on the reader's holdings: each holding's trend from its own closes, a loss from the
 * average cost, earnings on the report's schedule, whether the market report or I1 names it, and
 * portfolio-level concentration and stock share against the trading report's size guide. These are
 * conditions to look at, not instructions to sell. US dates are compared as written.
 */
import type { ClosePoint } from "../../api/marketData";
import type { MarketReportBundle } from "../../api/marketReports";
import type { PortfolioReportPayload } from "../../api/portfolioReport";
import { scheduledEarnings } from "../market-report/summaryRules";
import { i1Marks } from "../portfolio-report/i1Signal";
import { sizeGuide } from "../trading/tradingRules";
import type { Valuation, ValuedHolding } from "./valuation";

export type Trend = "상승 추세" | "단기 조정" | "추세 이탈" | "하락 추세" | "회복 시도" | "자료 부족";

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

/** Trend from closes only (no highs and lows): the position against the 20/50/200-day lines. */
export function trendOf(closes: readonly ClosePoint[]): { trend: Trend; ma50: number | null } {
  const values = closes.map((point) => point.close);
  if (values.length < 200) return { trend: "자료 부족", ma50: values.length >= 50 ? mean(values.slice(-50)) : null };
  const last = values.at(-1)!;
  const [ma20, ma50, ma200] = [20, 50, 200].map((window) => mean(values.slice(-window)));
  if (last < ma200 && ma50 < ma200) return { trend: "하락 추세", ma50 };
  if (last < ma50 && ma50 >= ma200) return { trend: "추세 이탈", ma50 };
  if (last >= ma50 && ma50 > ma200) return { trend: last < ma20 ? "단기 조정" : "상승 추세", ma50 };
  return { trend: "회복 시도", ma50 };
}

/** A loss from the average cost this large is flagged. */
export const LOSS_ALERT = -0.1;
/** One name above this share of the stocks is flagged. */
export const MAX_SINGLE_WEIGHT = 0.25;
/** Stock share above this while the trading report is in its defensive stance is flagged. */
export const DEFENSIVE_EQUITY_SHARE = 0.8;

export interface HoldingCheck { ticker: string; trend: Trend; notes: Array<{ tone: "warn" | "info"; text: string }> }

const pctText = (value: number) => `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value * 100).toFixed(1)}%`;

export function holdingCheck(
  row: ValuedHolding,
  closes: readonly ClosePoint[] | undefined,
  report: MarketReportBundle | null,
  i1: PortfolioReportPayload | null,
): HoldingCheck {
  const { ticker, market } = row.holding;
  const { trend } = closes ? trendOf(closes) : { trend: "자료 부족" as Trend };
  const notes: HoldingCheck["notes"] = [];
  if (trend === "추세 이탈") notes.push({ tone: "warn", text: "50일선 아래로 내려와 상승 추세가 꺾였습니다. 보유 이유와 손절 기준을 확인하세요." });
  if (trend === "하락 추세") notes.push({ tone: "warn", text: "200일선 아래 하락 추세입니다. 반등 시 비중 조절 여부를 검토하세요." });
  if (row.returnRate !== null && row.returnRate <= LOSS_ALERT) notes.push({ tone: "warn", text: `평균단가 대비 ${pctText(row.returnRate)}입니다.` });
  if (market === "US" && report) {
    const earnings = scheduledEarnings(report).find((item) => String(item.symbol ?? "").toUpperCase() === ticker);
    if (earnings) notes.push({ tone: "warn", text: `실적 발표 예정 ${String(earnings.report_date ?? "").slice(5, 10).replace("-", "/")}(미국 날짜) ${String(earnings.timing ?? "")}`.trim() });
    const leader = report.leaders.find((item) => String(item.ticker ?? "") === ticker);
    if (leader) notes.push({ tone: "info", text: `시장 리포트 대장주(${String(leader.group_display ?? leader.group ?? "")})` });
  }
  const mark = market === "US" ? i1Marks(i1).get(ticker) : undefined;
  if (mark) notes.push({ tone: "info", text: mark });
  return { ticker, trend, notes };
}

export interface PortfolioNote { tone: "warn" | "info"; text: string }

export function portfolioNotes(valuation: Valuation, checks: readonly HoldingCheck[], report: MarketReportBundle | null): PortfolioNote[] {
  const notes: PortfolioNote[] = [];
  for (const row of valuation.rows) {
    if (row.weight !== null && row.weight > MAX_SINGLE_WEIGHT) {
      notes.push({ tone: "warn", text: `${row.holding.ticker} 비중이 주식의 ${(row.weight * 100).toFixed(1)}%로 ${(MAX_SINGLE_WEIGHT * 100).toFixed(0)}%를 넘습니다.` });
    }
  }
  const broken = checks.filter((check) => check.trend === "추세 이탈" || check.trend === "하락 추세").map((check) => check.ticker);
  if (broken.length) notes.push({ tone: "warn", text: `추세가 꺾인 보유 종목: ${broken.join(", ")}` });
  if (valuation.unvalued) notes.push({ tone: "info", text: `시세가 없어 평가에서 빠진 종목 ${valuation.unvalued}개 — 가격을 직접 입력하면 포함됩니다.` });
  if (report) {
    const state = String(report.summary.state.state ?? "");
    const guide = sizeGuide(state, String(report.summary.state.risk_level ?? ""));
    if (valuation.cashKrw <= 0) notes.push({ tone: "info", text: "현금을 입력하면 시장 국면에 맞는 주식 비중인지 함께 점검합니다." });
    else if (guide.stance === "방어" && valuation.equityShare !== null && valuation.equityShare > DEFENSIVE_EQUITY_SHARE) {
      notes.push({ tone: "warn", text: `시장이 ${state}(신규 진입 ×${guide.multiplier}) 단계인데 주식 비중이 ${(valuation.equityShare * 100).toFixed(1)}%입니다.` });
    }
  }
  return notes;
}

/**
 * The swing mock account's buy list: the trading report's priority candidates with the price
 * levels the account trades on. Shared by the pipeline (scripts/swing/swingPlan.ts) and tests, so
 * the account and the trading page can never disagree about the candidates.
 */
import type { MarketReportBundle } from "../../api/marketReports";
import { priorityCandidates, swingCandidates } from "../trading/tradingRules";

export interface SwingPlanItem {
  ticker: string;
  name: string;
  kind: "종목" | "ETF";
  setup: string;
  /** The report's reference price (the market date's close, or the 20-day line). */
  reference: number;
  stop: number;
  stopBasis: string;
  /** 14-session ATR, for the trailing exit after the first take-profit point. */
  atr: number;
  target1: number;
  target2: number;
  mddTarget: number | null;
}

export interface SwingPlan {
  displayDate: string;
  marketDate: string;
  tradeDate: string | null;
  candidates: SwingPlanItem[];
}

export function swingPlan(bundle: MarketReportBundle): SwingPlan {
  const candidates = priorityCandidates(swingCandidates(bundle)).flatMap((row): SwingPlanItem[] => {
    const plan = row.plan;
    if (!plan || plan.stop === null || plan.stopBasis === null || plan.targets.length < 2) return [];
    const [first, second] = plan.targets;
    return [{
      ticker: row.ticker, name: row.name, kind: row.kind, setup: row.setup,
      reference: plan.entry, stop: plan.stop, stopBasis: plan.stopBasis,
      atr: (first.price - plan.entry) / first.atr,
      target1: first.price, target2: second.price, mddTarget: row.mddTarget?.price ?? null,
    }];
  });
  return { displayDate: bundle.displayDate, marketDate: bundle.marketDate, tradeDate: bundle.tradeDate ?? null, candidates };
}

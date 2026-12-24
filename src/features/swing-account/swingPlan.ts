/**
 * The swing mock account's buy list: the trading report's priority candidates with the price
 * levels the account trades on. Shared by the pipeline (scripts/swing/swingPlan.ts) and tests, so
 * the account and the trading page can never disagree about the candidates.
 */
import type { MarketReportBundle, PhaseName, TradeLevel } from "../../api/marketReports";
import { CANDIDATE_GROUP_RANKS, eventGate, eventRisks, priorityCandidates, sizeGuide, swingCandidates, type EventRisk, type SwingCandidate } from "../trading/tradingRules";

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
  /** The day's size: the report's guide (×1 … ×0.25), or the four-phase size (하락·완만 ×0.5, 하락·공포 ×1.33); null when unknown. */
  sizeMultiplier: number | null;
  /** The four-phase phase of the report (null for a report without marketPhase: the report's candidates apply). */
  phase: PhaseName | null;
  candidates: SwingPlanItem[];
}

/**
 * Strategy-research snapshot of the same report: every swing candidate (not only the priority ones
 * the account buys) with its raw trade levels, and the market context the report gave that day.
 * Collected next to the account so alternative entry and exit rules can be tested later.
 */
export interface SwingResearch {
  market: { state: string | null; risk: string | null; sizeMultiplier: number | null; stance: string; eventGate: string | null; events: EventRisk[] };
  universe: (SwingCandidate & { priority: boolean; level: TradeLevel | null })[];
}

/** `topRanks` other than the page's CANDIDATE_GROUP_RANKS is only for the selection review (how many groups to draw from). */
export function swingResearch(bundle: MarketReportBundle, topRanks = CANDIDATE_GROUP_RANKS): SwingResearch {
  const text = (value: unknown) => (value === null || value === undefined || value === "" ? null : String(value));
  const state = text(bundle.summary.state?.state);
  const risk = text(bundle.summary.state?.risk_level);
  const guide = sizeGuide(state ?? "", risk ?? "");
  const risks = eventRisks(bundle);
  const rows = swingCandidates(bundle, topRanks);
  const priority = new Set(priorityCandidates(rows).map((row) => row.key));
  const levels = new Map((bundle.tradeLevels ?? []).map((level) => [level.ticker, level]));
  return {
    market: { state, risk, sizeMultiplier: guide.multiplier, stance: guide.stance, eventGate: eventGate(risks), events: risks },
    universe: rows.map((row) => ({ ...row, priority: priority.has(row.key), level: levels.get(row.ticker) ?? null })),
  };
}

/** The report's priority candidates with their trade levels (the account's buy list before the four phases). */
function reportCandidates(bundle: MarketReportBundle, topRanks: number): SwingPlanItem[] {
  return priorityCandidates(swingCandidates(bundle, topRanks)).flatMap((row): SwingPlanItem[] => {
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
}

/**
 * The account's buy list under the four-phase method (user decision 2026-12-23): 추세 상승 / 보합 /
 * 하락·공포 buy the phase's ETFs (none in the first days of 하락·공포); 하락·완만 buys the report's
 * priority candidates except the strong ones, at ×0.5, or on a rebound date (marketPhase.rebound.on, user
 * decision 2026-12-24) the phase's sector ETFs at ×0.5. On a warning date (marketPhase.warning.on, rule R3,
 * user decision 2026-12-24) every phase but 하락·공포 buys the phase's safe assets (GLD, UUP, XLU) at its size.
 * A report without marketPhase keeps the report's list.
 */
export function swingPlan(bundle: MarketReportBundle, topRanks = CANDIDATE_GROUP_RANKS): SwingPlan {
  const guide = sizeGuide(String(bundle.summary.state?.state ?? ""), String(bundle.summary.state?.risk_level ?? ""));
  const base = { displayDate: bundle.displayDate, marketDate: bundle.marketDate, tradeDate: bundle.tradeDate ?? null };
  const phase = bundle.marketPhase;
  if (!phase) return { ...base, sizeMultiplier: guide.multiplier, phase: null, candidates: reportCandidates(bundle, topRanks) };
  const sizeMultiplier = phase.sizeMultiplier ?? guide.multiplier;
  if (phase.phase === "하락·완만" && !phase.rebound?.on && !phase.warning?.on) {
    const excluded = new Set(phase.excluded);
    const candidates = reportCandidates(bundle, topRanks).filter((item) => !excluded.has(item.ticker));
    return { ...base, sizeMultiplier, phase: phase.phase, candidates };
  }
  const candidates = phase.candidates.map(({ metrics: _metrics, ...item }) => item);
  return { ...base, sizeMultiplier, phase: phase.phase, candidates };
}

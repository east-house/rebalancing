import { displayBundle, displayIndexItem } from "../lib/marketTerms";
import { reportJson as fetchJson } from "./reportTransport";

export interface MarketReportIndexItem {
  publicationStatus?: string;
  displayDate: string;
  marketDate: string;
  generatedAt: string;
  state: string;
  riskLevel: string;
  topSector: string;
  topTheme: string;
}

export interface MarketReportIndex {
  releaseId?: string;
  schemaVersion: number;
  updatedAt: string;
  latestDisplayDate: string;
  reports: MarketReportIndexItem[];
}

export type MarketReportRow = Record<
  string,
  string | number | boolean | null
>;

export interface MarketReportBundle {
  releaseId?: string;
  reconstructed?: boolean;
  schemaVersion: number;
  displayDate: string;
  marketDate: string;
  /** US session the report is read for (first XNYS session on/after displayDate). Reports from 2026-12-03 on. */
  tradeDate?: string;
  generatedAt: string;
  purpose: string;
  dashboardImage?: string;
  summary: {
    state: MarketReportRow;
    topSector: MarketReportRow | null;
    weakestSector: MarketReportRow | null;
    topTheme: MarketReportRow | null;
  };
  indices: MarketReportRow[];
  risks: MarketReportRow[];
  sectors: MarketReportRow[];
  themes: MarketReportRow[];
  leaders: MarketReportRow[];
  macro: MarketReportRow[];
  todayEvents: MarketReportRow[];
  upcomingEvents: MarketReportRow[];
  news: MarketReportRow[];
  macroAxes?: MarketReportRow[];
  newsClusters?: MarketReportRow[];
  /** Korean issue sentences checked against their sources (issue_briefs.py, reports from 2026-12-31 on). */
  issueBriefs?: IssueBrief[];
  /** A reconstructed report's news after its scheduled publication, removed later (trim_reconstructed_news). */
  newsRevision?: { cutoff: string; removed: MarketReportRow[] };
  /** Scheduled earnings of covered companies over the next US business days (reports from 2026-11 on). */
  earnings?: MarketReportRow[];
  transmissions?: MarketReportRow[];
  quality: Record<string, unknown>;
  /** Input for the trading report (reports from 2026-12 on); the market report itself stays descriptive. */
  tradingContext?: TradingContext;
  /** Price levels per leader / theme ETF / sector ETF for entry and stop conditions (reports from 2026-12 on). */
  tradeLevels?: TradeLevel[];
  /** Last 60 daily bars [date, open, high, low, close] of each trade-level ticker, up to the market date (reports from 2026-12 on). */
  tradeCandles?: Record<string, CandleBar[]>;
  /** The swing account's four phases and the day's phase plan (market_phase.py, reports from 2026-12-23 on). */
  marketPhase?: MarketPhase | null;
}

export interface IssueBriefSource { title: string; publisher: string; url: string; license?: string }

export interface IssueBrief {
  topic: string;
  headline: string;
  what: string;
  /** Empty when no source states a reason or the sentence did not pass the check. */
  why: string;
  next: string;
  sources: IssueBriefSource[];
}

export type PhaseName = "추세 상승" | "보합" | "하락·완만" | "하락·공포";

export interface PhaseItem {
  ticker: string;
  name: string;
  kind: "ETF";
  setup: string;
  reference: number;
  stop: number;
  stopBasis: string;
  atr: number;
  target1: number;
  target2: number;
  mddTarget: null;
  metrics?: Record<string, number | null>;
}

/** 하락·완만 rebound signal (market_report_pipeline/market_phase.py rebound_signal). */
export interface PhaseRebound {
  on: boolean;
  /** Share of S&P 500 members above their own 20-day average. */
  breadth: number | null;
  /** Change of that share over 10 market dates (the signal needs +0.20 or more). */
  breadthChange: number | null;
  /** The dollar ETF (UUP) closed below its 20-day average; null without its prices. */
  dollarBelowAvg: boolean | null;
}

/** Warning date (rule R3, market_report_pipeline/market_phase.py warning_signal; from 2026-12-24). */
export interface PhaseWarning {
  on: boolean;
  /** VIX or SPY's 20-day volatility in its lowest 20% of a year, or SPY near its high with VIX under 16. */
  quiet: boolean;
  quietBy: string[];
  signs: { smallCap: boolean; gold: boolean; calm: boolean };
  /** Russell 2000 ÷ S&P 500 over 20 market dates (sign at −1.52% or lower). */
  smallCapChange: number | null;
  /** Gold futures over 20 market dates (sign above +3.17%). */
  goldChange: number | null;
  /** Market dates since VIX last closed at 20 or above (sign above 44). */
  calmSessions: number;
}

export interface MarketPhase {
  version: number;
  marketDate: string;
  phase: PhaseName;
  rawPhase: PhaseName;
  /** Market dates the confirmed phase has lasted, this one included. */
  age: number;
  confirmSessions: number;
  inputs: { gap50: number; gap200: number; drawdown: number; vix: number };
  /** Size relative to the usual slot; null keeps the trading report's size guide. */
  sizeMultiplier: number | null;
  exits: "trail" | "default";
  fearWaitSessions: number;
  /** The ETFs the phase buys (추세 상승, 보합, 하락·공포 from its 4th date). */
  candidates: PhaseItem[];
  /** 하락·완만: report candidates left out as already strong (top 20% of members by 60-day return or 50-day gap). */
  excluded: string[];
  /**
   * 하락·완만 only (null in other phases; absent before 2026-12-24): the rebound signal. When on, the phase's
   * candidates are the sector ETFs it buys instead of the report's candidates.
   */
  rebound?: PhaseRebound | null;
  /** Absent before version 3. When on (and the phase is not 하락·공포), the candidates are the safe assets. */
  warning?: PhaseWarning | null;
  safeAssets?: string[];
  universe: string[];
  history: { marketDate: string; raw: PhaseName; phase: PhaseName }[];
  /** Made later from daily prices for a report published before it carried the phase. */
  backfilled?: boolean;
}

export type CandleBar = [date: string, open: number, high: number, low: number, close: number];

export interface TradeLevel {
  ticker: string;
  role: "sector_leader" | "theme_leader" | "theme_etf" | "sector_etf";
  /** Sector (pipeline English name) or theme the ticker represents. */
  group: string;
  date: string;
  close: number | null;
  ma20: number | null;
  ma50: number | null;
  /** Highest close of the 55 sessions before the last one (the chart phase's breakout level). */
  prior_high_55: number | null;
  swing_low_20: number | null;
  atr14: number | null;
  atr_stop: number | null;
  chart_phase: string;
}

export interface TradingContext {
  tradeDate: string;
  stateChange: {
    current: string | null;
    riskLevel: string | null;
    /** Same rules on the previous session / five sessions earlier; null for reports before the field existed. */
    previous1d: string | null;
    previous5d: string | null;
    previousRisk1d: string | null;
    changed1d: boolean;
    changed5d: boolean;
  };
  sectorShifts: RankShift[];
  themeShifts: RankShift[];
  themeMoves: Array<{
    theme: string; window: string; return: number | null; relative: number | null;
    cause: string; headline: string | null; url: string | null;
  }>;
  /** Official releases (time is US Eastern) and earnings dated on tradeDate. */
  eventRisks: Array<{ kind: "경제지표" | "실적"; time: string | null; label: string | null; source?: string; symbol?: string }>;
  qualityFlags: Array<{ code: string; detail: string }>;
}

export interface RankShift { name: string; rank: number; change1d: number; change5d: number | null }

function assertIndex(value: MarketReportIndex): MarketReportIndex {
  if (![1, 2].includes(value.schemaVersion) || !Array.isArray(value.reports)) {
    throw new Error("지원하지 않는 시장 리포트 목록 형식입니다.");
  }
  return value;
}

function assertBundle(value: MarketReportBundle): MarketReportBundle {
  if (
    ![1, 2].includes(value.schemaVersion)
    || !value.displayDate
    || !value.marketDate
    || !value.summary
  ) {
    throw new Error("지원하지 않는 시장 리포트 형식입니다.");
  }
  return value;
}

export async function loadMarketReportIndex(): Promise<MarketReportIndex> {
  const index = assertIndex(
    await fetchJson<MarketReportIndex>(
      "/api/market-reports",
      "/data/market-reports/index.json",
    ),
  );
  return { ...index, reports: index.reports.map(displayIndexItem) };
}

export async function loadMarketReport(displayDate: string, releaseId?: string): Promise<MarketReportBundle> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(displayDate)) {
    throw new Error("잘못된 리포트 날짜입니다.");
  }
  return displayBundle(assertBundle(
    await fetchJson<MarketReportBundle>(
      `/api/market-reports/${displayDate}${releaseId ? `?release=${encodeURIComponent(releaseId)}` : ""}`,
      `/data/market-reports/${displayDate}.json`,
    ),
  ));
}

export function koreaCalendarDate(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const value = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${value.year}-${value.month}-${value.day}`;
}

export function selectReportForKoreaDate(
  reports: readonly MarketReportIndexItem[],
  now = new Date(),
): MarketReportIndexItem | undefined {
  return reportsAvailableForKoreaDate(reports, now)[0];
}

function isReportAvailable(report: MarketReportIndexItem, now: Date): boolean {
  if (report.publicationStatus === "published") return true;
  const displayDay = new Date(`${report.displayDate}T12:00:00+09:00`).getUTCDay();
  if (displayDay === 0 || displayDay === 6) return false;
  const releaseTime = Date.parse(`${report.displayDate}T07:30:00+09:00`);
  if (!Number.isFinite(releaseTime) || releaseTime > now.getTime()) return false;

  return true;
}

export function reportsAvailableForKoreaDate(
  reports: readonly MarketReportIndexItem[],
  now = new Date(),
): MarketReportIndexItem[] {
  return [...reports]
    .filter((report) => isReportAvailable(report, now))
    .sort((left, right) => right.displayDate.localeCompare(left.displayDate));
}

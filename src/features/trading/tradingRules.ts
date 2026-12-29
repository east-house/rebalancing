/**
 * Trading report rules: how the market report's state, events and leaders translate into trading
 * conditions. The market report describes the market; everything here is a rule-based condition
 * the reader applies, never a buy or sell recommendation. No dates are read or converted — the
 * trade date is the bundle's existing `tradeDate`.
 */
import type { CandleBar, MarketReportBundle, MarketReportIndexItem, MarketReportRow, TradeLevel, TradingContext } from "../../api/marketReports";
import { phaseTerm } from "../../lib/marketTerms";

const num = (row: MarketReportRow | null | undefined, key: string): number | null => {
  const value = row?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
};
const str = (row: MarketReportRow | null | undefined, key: string): string => {
  const value = row?.[key];
  return value === null || value === undefined ? "" : String(value).trim();
};

/** General response principles per market state (display terms, see lib/marketTerms.ts). Moved from the market report. */
const POSTURE: Record<string, string> = {
  "하락 추세": "지수가 추세를 회복하기 전까지는 신규 매수를 나눠서 작게 하고 손절 기준을 짧게 두는 구간입니다. 반등이 나와도 50일선을 되찾기 전에는 추세 전환으로 보지 않습니다.",
  "조정": "고점 대비 의미 있게 내려온 조정 구간입니다. 추격 매수보다 지지선 확인 뒤 나눠서 접근하고, 상대강도 상위 업종을 중심으로 관찰합니다.",
  "눌림목": "200일선 위 상승 구조는 유지된 단기 조정입니다. 50일선 부근에서 지지되는지가 핵심이며, 이탈하면 조정 국면으로 넘어갈 수 있습니다.",
  "기술적 반등": "장기 이동평균선을 회복하려는 반등 구간입니다. 200일선 안착과 고점 회복을 확인하기 전까지는 비중을 서두르지 않습니다.",
  "상승 확산": "지수가 고점 근처에서 다수 종목이 함께 오르는, 추세 추종에 우호적인 구간입니다. 상위 섹터 대장주의 눌림을 관찰하되 과열 종목 추격은 피합니다.",
  "상승 집중": "지수는 고점 근처지만 소수 대형주가 끌고 있습니다. 지수만 보고 따라가기보다 상승이 다른 종목으로 퍼지는지 확인합니다.",
  "상승 추세": "지수가 이동평균선 위에서 상승 추세를 이어 가는 구간입니다. 20일선·50일선 지지를 기준으로 추세 유지 여부를 확인합니다.",
};

export function posture(state: string, risk: string): string {
  const base = POSTURE[phaseTerm(state)] ?? "시장 국면 판정 자료가 없어 지수와 시장 폭을 직접 확인해야 합니다.";
  return risk === "높음" ? `${base} 위험 수준이 높아 변동성이 크므로 평소보다 포지션 크기를 작게 잡는 것이 일반적입니다.` : base;
}

/** New-position size relative to a normal position, per market state (decided 2026-12-05). */
export const SIZE_STEPS = [1, 0.75, 0.5, 0.25] as const;
const SIZE_BY_STATE: Record<string, number> = {
  "상승 확산": 1, "상승 추세": 1,
  "상승 집중": 0.75, "눌림목": 0.75,
  "조정": 0.5, "기술적 반등": 0.5,
  "하락 추세": 0.25,
};

export interface SizeGuide { multiplier: number | null; base: number | null; reducedForRisk: boolean; stance: "공격" | "중립" | "방어" | "판정 불가" }

/** High risk lowers the multiplier one step; the smallest step stays 0.25. */
export function sizeGuide(state: string, risk: string): SizeGuide {
  const base = SIZE_BY_STATE[phaseTerm(state)] ?? null;
  if (base === null) return { multiplier: null, base: null, reducedForRisk: false, stance: "판정 불가" };
  const index = SIZE_STEPS.indexOf(base as (typeof SIZE_STEPS)[number]);
  const reducedForRisk = risk === "높음" && index < SIZE_STEPS.length - 1;
  const multiplier = reducedForRisk ? SIZE_STEPS[index + 1] : base;
  return { multiplier, base, reducedForRisk, stance: multiplier >= 1 ? "공격" : multiplier >= 0.5 ? "중립" : "방어" };
}

/** What the market structure adds for individual stocks (index weak but broad, or strong but narrow). */
const SPLIT_LINES: Record<string, string> = {
  "weak-index-broad": "다수 종목의 추세가 살아 있어 시장 전체의 하락으로 보지 않고, 시장 폭이 받쳐 주는 업종을 중심으로 봅니다.",
  "strong-index-narrow": "상승이 소수 종목에 몰려 있어 지수만 보고 따라가지 않습니다.",
};

/** Releases that move the whole market; trading around them is gated. */
const MAJOR_RELEASE = /employment situation|consumer price index|fomc|federal open market/i;

export interface Principle { scope: "지수" | "종목" | "물가" | "일정"; text: string }

export function principles(report: MarketReportBundle, split: string | null): Principle[] {
  const state = report.summary.state;
  const lines: Principle[] = [{ scope: "지수", text: posture(str(state, "state"), str(state, "risk_level")) }];
  if (split && SPLIT_LINES[split]) lines.push({ scope: "종목", text: SPLIT_LINES[split] });
  const inflation = (report.macroAxes ?? []).find((row) => str(row, "axis") === "물가");
  if (str(inflation, "status") === "재가속") {
    lines.push({ scope: "물가", text: "물가 상승률이 다시 오르는 구간이라 금리에 민감한 성장주 비중 확대는 서두르지 않습니다." });
  }
  const gate = eventGate(eventRisks(report));
  if (gate) lines.push({ scope: "일정", text: gate });
  return lines;
}

export type EventRisk = TradingContext["eventRisks"][number];

/**
 * Releases and earnings on the trade date. Reports published before tradingContext existed derive
 * the same list from their schedule rows and tradeDate (US dates as written, no conversion).
 */
export function eventRisks(report: MarketReportBundle): EventRisk[] {
  if (report.tradingContext) return report.tradingContext.eventRisks;
  const day = report.tradeDate;
  if (!day) return [];
  const releases: EventRisk[] = report.upcomingEvents
    .filter((row) => str(row, "event_time").slice(0, 10) === day)
    .map((row) => ({ kind: "경제지표", time: str(row, "event_time").slice(11, 16) || null, label: str(row, "event") || null, source: str(row, "source") }));
  const earnings: EventRisk[] = (report.earnings ?? [])
    .filter((row) => row.estimated !== true) // shown in the market report only
    .filter((row) => str(row, "report_date").slice(0, 10) === day)
    .map((row) => ({ kind: "실적", time: str(row, "timing") || null, label: str(row, "name") || null, symbol: str(row, "symbol") }));
  return [...releases, ...earnings];
}

/** A sentence gating new entries when a major release falls on the trade date. */
export function eventGate(risks: EventRisk[]): string | null {
  const major = risks.filter((risk) => risk.kind === "경제지표" && MAJOR_RELEASE.test(risk.label ?? ""));
  if (!major.length) return null;
  const names = major.map((risk) => `${risk.time ?? ""}(미 동부시간) ${risk.label ?? ""}`.trim()).join(", ");
  return `매매일에 ${names} 발표가 있습니다. 발표 전에는 신규 진입을 보류하고, 발표 후 지수 반응을 확인한 뒤 나눠서 접근합니다.`;
}

export type Setup = "돌파" | "눌림 매수" | "추세 추종" | "전환 관찰" | "추격 금지" | "제외";

/** Setup per chart phase (display terms); the entry and stop wording are conditions, not prices. */
export const SETUPS: Record<string, { setup: Setup; entry: string; stop: string }> = {
  "고점 돌파": { setup: "돌파", entry: "55일 고점 위 종가 유지", stop: "돌파 전 고점 아래로 복귀" },
  "눌림목": { setup: "눌림 매수", entry: "20일선 지지 확인 후", stop: "50일선 종가 이탈" },
  "상승 추세": { setup: "추세 추종", entry: "20일선 근처까지 되돌림 시", stop: "50일선 종가 이탈" },
  "추세 전환": { setup: "전환 관찰", entry: "50일선 위 안착 확인 후 소규모", stop: "최근 스윙 저점 이탈" },
  "과열": { setup: "추격 금지", entry: "20일선까지 되돌림 대기", stop: "—" },
};

export function setupOf(phase: string): { setup: Setup; entry: string; stop: string } {
  return SETUPS[phaseTerm(phase)] ?? { setup: "제외", entry: "—", stop: "—" };
}

export interface SwingCandidate {
  key: string;
  kind: "종목" | "ETF";
  ticker: string;
  name: string;
  group: string;
  groupRank: number;
  phase: string;
  setup: Setup;
  entry: string;
  stop: string;
  return20d: number | null;
  volumeRatio: number | null;
  warnings: string[];
  plan: PricePlan | null;
  /** The market date's close (the last price the report knew). */
  close: number | null;
  /** Take-profit by the candles' maximum drawdown (needs the report's candles). */
  mddTarget: { price: number; pct: number; mdd: number } | null;
}

/** Stop below the entry by two 14-session ATRs: the reference stop shown beside the chart stop. */
export const ATR_STOP_MULTIPLE = 2;
/**
 * Take-profit points above the entry in 14-session ATRs: the first (sell part) at the ATR stop's
 * distance (1:1), the second at twice it (2:1). After the first, the rest trails TRAIL_ATR ATRs
 * under the highest close.
 */
export const TARGET_ATR_MULTIPLES = [2, 4] as const;
export const TRAIL_ATR = 3;
/**
 * Holding limits in trading sessions. A move of k ATRs takes about k² sessions on a random walk,
 * so the 2-ATR first point is ~4 sessions and the 4-ATR second ~16: without the first point by
 * FIRST_TARGET_SESSIONS the setup has failed, and nothing is held past MAX_HOLD_SESSIONS.
 */
export const FIRST_TARGET_SESSIONS = 10;
export const MAX_HOLD_SESSIONS = 20;

/** Largest close-to-close fall from a running peak over the bars, as a negative ratio (0 if none). */
export function maxDrawdown(bars: CandleBar[]): number {
  let peak = -Infinity;
  let worst = 0;
  for (const bar of bars) {
    peak = Math.max(peak, bar[4]);
    worst = Math.min(worst, bar[4] / peak - 1);
  }
  return worst;
}

/**
 * Take-profit by the period's maximum drawdown: a rise as large as the deepest fall of the last
 * bars (the stock's own swing size) above the entry. Null without bars or without a fall.
 */
export function mddTarget(bars: CandleBar[] | undefined, entry: number | null | undefined): { price: number; pct: number; mdd: number } | null {
  if (!bars?.length || !finite(entry)) return null;
  const mdd = maxDrawdown(bars);
  if (mdd >= 0) return null;
  return { mdd, pct: -mdd, price: entry * (1 - mdd) };
}
/** A breakout stop sits this many ATRs under the old high, so ordinary noise does not trigger it. */
export const BREAKOUT_BUFFER_ATR = 0.5;
/** A chart stop farther than this many ATRs is flagged: the position must be smaller to keep the same risk. */
export const WIDE_STOP_ATR = 3;
/** Same extension test as the pipeline's 과열 phase: 10% or 2.5 ATRs above the 20-day line. */
const OVEREXTENDED_GAP = 0.1;
const OVEREXTENDED_ATR = 2.5;

/** Far above the 20-day line any setup is a chase; waiting for the pullback is the condition. */
export function overextended(level: TradeLevel | undefined): boolean {
  if (!level || !finite(level.close) || !finite(level.ma20) || level.ma20 <= 0) return false;
  const gap = level.close / level.ma20 - 1;
  const atrRatio = finite(level.atr14) ? level.atr14 / level.close : 0;
  return gap > Math.max(OVEREXTENDED_GAP, OVEREXTENDED_ATR * atrRatio);
}

/**
 * Prices for a setup: the entry reference (the close, or the 20-day line when the setup waits
 * for a pullback), the chart stop (breakout level, 50-day line or swing low) and the ATR stop.
 * A stop at or above the entry is dropped rather than shown as a negative distance.
 */
export interface PricePlan {
  close: number;
  entry: number;
  entryBasis: "종가" | "20일선";
  stop: number | null;
  stopBasis: "돌파 전 고점" | "20일선" | "50일선" | "20일 저점" | null;
  stopPct: number | null;
  atrStop: number | null;
  atrStopPct: number | null;
  /** First and second take-profit points (entry + TARGET_ATR_MULTIPLES ATRs). */
  targets: { price: number; pct: number; atr: number }[];
  /** Chart stop more than WIDE_STOP_ATR ATRs away. */
  wide: boolean;
}

const finite = (value: number | null | undefined): value is number => typeof value === "number" && Number.isFinite(value);

export function pricePlan(setup: Setup, level: TradeLevel | undefined): PricePlan | null {
  if (!level || !finite(level.close) || setup === "제외") return null;
  const waitsForPullback = setup === "추세 추종" || setup === "추격 금지";
  if (waitsForPullback && !finite(level.ma20)) return null;
  const entry = waitsForPullback ? level.ma20! : level.close;
  let stop: number | null = null;
  let stopBasis: PricePlan["stopBasis"] = null;
  if (setup === "돌파") {
    // Half an ATR under the old high; just after a breakout the old high can still be above the
    // close, and the 20-day line then holds the stop.
    const buffer = finite(level.atr14) ? BREAKOUT_BUFFER_ATR * level.atr14 : 0;
    const breakoutStop = finite(level.prior_high_55) ? level.prior_high_55 - buffer : null;
    [stop, stopBasis] = breakoutStop !== null && breakoutStop < entry ? [breakoutStop, "돌파 전 고점"] : [level.ma20, "20일선"];
  } else if (setup === "눌림 매수" || setup === "추세 추종") {
    [stop, stopBasis] = [level.ma50, "50일선"];
  } else if (setup === "전환 관찰") {
    [stop, stopBasis] = [level.swing_low_20, "20일 저점"];
  }
  if (!finite(stop) || stop >= entry) [stop, stopBasis] = [null, null];
  const atrStop = setup !== "추격 금지" && finite(level.atr14) ? entry - ATR_STOP_MULTIPLE * level.atr14 : null;
  const wide = stop !== null && finite(level.atr14) && level.atr14 > 0 && (entry - stop) / level.atr14 > WIDE_STOP_ATR;
  const targets = finite(level.atr14) && level.atr14 > 0
    ? TARGET_ATR_MULTIPLES.map((atr) => ({ atr, price: entry + atr * level.atr14!, pct: (atr * level.atr14!) / entry }))
    : [];
  return {
    wide, targets,
    close: level.close, entry, entryBasis: waitsForPullback ? "20일선" : "종가",
    stop, stopBasis, stopPct: stop === null ? null : stop / entry - 1,
    atrStop, atrStopPct: atrStop === null ? null : atrStop / entry - 1,
  };
}

/** Top groups that supply candidates: the three strongest sectors and three strongest themes. */
export const CANDIDATE_GROUP_RANKS = 3;

function groupRanks(report: MarketReportBundle): (scope: string, group: string) => number {
  const ranks = new Map<string, number>();
  for (const row of report.sectors) ranks.set(`sector:${str(row, "sector")}`, num(row, "rank") ?? Infinity);
  for (const row of report.themes) ranks.set(`theme:${str(row, "theme")}`, num(row, "rank") ?? Infinity);
  return (scope, group) => ranks.get(`${scope}:${group}`) ?? Infinity;
}

/** Setup from the phase, turned into a chase when the price is far above its 20-day line. */
function setupFor(phase: string, level: TradeLevel | undefined): { setup: Setup; entry: string; stop: string } {
  const base = setupOf(phase);
  return base.setup !== "제외" && base.setup !== "추격 금지" && overextended(level) ? SETUPS["과열"] : base;
}

function planWarnings(plan: PricePlan | null): string[] {
  return plan?.wide && plan.stopPct !== null ? [`손절폭 큼(${(plan.stopPct * 100).toFixed(1).replace("-", "−")}%) · 규모 축소`] : [];
}

function warningsFor(report: MarketReportBundle, ticker: string, theme: string | null): string[] {
  const warnings: string[] = [];
  const earnings = eventRisks(report).find((risk) => risk.kind === "실적" && risk.symbol === ticker);
  if (earnings) warnings.push(`매매일 실적 발표(${earnings.time ?? "시각 미정"})`);
  const move = theme ? (report.tradingContext?.themeMoves ?? []).find((item) => item.theme === theme) : undefined;
  if (move?.cause === "원인 미확인") warnings.push("테마 급변 원인 미확인");
  return warnings;
}

const closeOf = (level: TradeLevel | undefined): number | null => (level && finite(level.close) ? level.close : null);

const SETUP_ORDER: Setup[] = ["돌파", "눌림 매수", "추세 추종", "전환 관찰", "추격 금지", "제외"];

/** Leaders of the top sectors and themes plus the top themes' proxy ETFs, best setups first. */
export function swingCandidates(report: MarketReportBundle, topRanks = CANDIDATE_GROUP_RANKS): SwingCandidate[] {
  const rankOf = groupRanks(report);
  const levels = new Map((report.tradeLevels ?? []).map((level) => [level.ticker, level]));
  const seen = new Set<string>();
  const stocks: SwingCandidate[] = [];
  for (const row of report.leaders) {
    const scope = str(row, "scope");
    const group = str(row, "group");
    const ticker = str(row, "ticker");
    const rank = rankOf(scope, group);
    if (!ticker || rank > topRanks || seen.has(ticker)) continue;
    seen.add(ticker);
    const phase = str(row, "chart_phase");
    const setup = setupFor(phase, levels.get(ticker));
    const plan = pricePlan(setup.setup, levels.get(ticker));
    stocks.push({
      key: `stock-${ticker}`, kind: "종목", ticker, name: str(row, "name") || ticker,
      group: str(row, "group_display") || group, groupRank: rank, phase, ...setup,
      return20d: num(row, "return_20d"), volumeRatio: num(row, "volume_ratio_20"),
      warnings: [...warningsFor(report, ticker, scope === "theme" ? group : null), ...planWarnings(plan)],
      plan, close: closeOf(levels.get(ticker)), mddTarget: null,
    });
  }
  const etfs: SwingCandidate[] = report.themes
    .filter((row) => (num(row, "rank") ?? Infinity) <= topRanks && str(row, "proxy"))
    .map((row) => {
      const phase = str(row, "proxy_phase");
      const setup = setupFor(phase, levels.get(str(row, "proxy")));
      const plan = pricePlan(setup.setup, levels.get(str(row, "proxy")));
      return {
        key: `etf-${str(row, "proxy")}`, kind: "ETF" as const, ticker: str(row, "proxy"), name: `${str(row, "theme")} 대표 ETF`,
        group: str(row, "theme"), groupRank: num(row, "rank") ?? Infinity, phase, ...setup,
        return20d: num(row, "return_20d"), volumeRatio: null,
        warnings: [...warningsFor(report, str(row, "proxy"), str(row, "theme")), ...planWarnings(plan)],
        plan, close: closeOf(levels.get(str(row, "proxy"))), mddTarget: null,
      };
    });
  // Sector ETFs of the top sectors; only reports with trade levels know their ETF and phase.
  const sectorNames = new Map(report.sectors.map((row) => [str(row, "sector"), str(row, "sector_display")]));
  const sectorEtfs: SwingCandidate[] = (report.tradeLevels ?? [])
    .filter((level) => level.role === "sector_etf" && rankOf("sector", level.group) <= topRanks)
    .map((level) => {
      const phase = phaseTerm(level.chart_phase);
      const setup = setupFor(phase, level);
      const plan = pricePlan(setup.setup, level);
      const display = sectorNames.get(level.group) || level.group;
      return {
        key: `etf-${level.ticker}`, kind: "ETF" as const, ticker: level.ticker, name: `${display.split(" (")[0]} 섹터 ETF`,
        group: display, groupRank: rankOf("sector", level.group), phase, ...setup,
        return20d: null, volumeRatio: null, warnings: [...warningsFor(report, level.ticker, null), ...planWarnings(plan)],
        plan, close: closeOf(level), mddTarget: null,
      };
    });
  return [...stocks, ...etfs, ...sectorEtfs]
    .map((row) => ({ ...row, mddTarget: row.plan && row.setup !== "제외" ? mddTarget(report.tradeCandles?.[row.ticker], row.plan.entry) : null }))
    .sort((a, b) => SETUP_ORDER.indexOf(a.setup) - SETUP_ORDER.indexOf(b.setup) || a.groupRank - b.groupRank);
}

/** Setups that can be acted on at the reference price with a chart stop under it. */
const ACTIONABLE: Setup[] = ["돌파", "눌림 매수", "추세 추종"];
export const PRIORITY_LIMIT = 5;

/**
 * Candidates to look at first: an actionable setup with a chart stop that is not too far (a wide
 * stop is flagged instead) and no earnings on the trade date; best setup, strongest group, then
 * the shortest stop first.
 */
export function priorityCandidates(rows: SwingCandidate[], limit = PRIORITY_LIMIT): SwingCandidate[] {
  const stopDistance = (row: SwingCandidate) => Math.abs(row.plan?.stopPct ?? Infinity);
  return rows
    .filter((row) => ACTIONABLE.includes(row.setup) && row.plan?.stop != null && !row.plan.wide
      && !row.warnings.some((warning) => warning.startsWith("매매일 실적")))
    .sort((a, b) => SETUP_ORDER.indexOf(a.setup) - SETUP_ORDER.indexOf(b.setup) || a.groupRank - b.groupRank
      || stopDistance(a) - stopDistance(b))
    .slice(0, limit);
}

const QUALITY_TEXT: Record<string, string> = {
  delisted_excluded: "거래가 끝난 종목 제외",
  stale_symbols: "최신 가격이 없는 종목",
  rates_other_session: "금리 관측일 불일치",
  calendar_fallback: "공식 일정 대체 목록 사용",
  news_feed_failures: "뉴스 수집 일부 실패",
  earnings_missing: "실적 일정 없음",
  rotation_incomplete: "순위 비교 일부 실패",
};

export function qualityText(flag: { code: string; detail: string }): string {
  return `${QUALITY_TEXT[flag.code] ?? flag.code}: ${flag.detail}`;
}

export interface StateChangeView {
  current: string; previous1d: string | null; previous5d: string | null; changed1d: boolean; changed5d: boolean;
  /** True when read from earlier published reports because the report has no tradingContext. */
  fromArchive: boolean;
}

/** One published report per earlier US session (the latest report of that session), newest first. */
function earlierSessions(report: MarketReportBundle, archive: readonly Pick<MarketReportIndexItem, "displayDate" | "marketDate" | "state">[]) {
  const bySession = new Map<string, string>();
  for (const item of [...archive].sort((a, b) => a.displayDate.localeCompare(b.displayDate))) {
    if (item.marketDate < report.marketDate && item.state) bySession.set(item.marketDate, item.state);
  }
  return [...bySession].sort(([a], [b]) => b.localeCompare(a)).map(([, state]) => state);
}

/**
 * State now and one and five sessions earlier, in display terms. Reports from before
 * tradingContext take the earlier states from the published archive (the index's state of the
 * report for the previous and fifth previous US session; a holiday repeat of the same session
 * is skipped), so they compare like-for-like published states.
 */
export function stateChange(report: MarketReportBundle, archive: readonly Pick<MarketReportIndexItem, "displayDate" | "marketDate" | "state">[] = []): StateChangeView {
  const change = report.tradingContext?.stateChange;
  const current = str(report.summary.state, "state");
  const term = (value: string | null | undefined) => (value ? phaseTerm(value) : null);
  if (!change && archive.length) {
    const sessions = earlierSessions(report, archive);
    const [previous1d, previous5d] = [sessions[0] ?? null, sessions[4] ?? null];
    return {
      current, previous1d: term(previous1d), previous5d: term(previous5d),
      changed1d: previous1d !== null && previous1d !== current, changed5d: previous5d !== null && previous5d !== current, fromArchive: true,
    };
  }
  return {
    current,
    previous1d: term(change?.previous1d),
    previous5d: term(change?.previous5d),
    changed1d: Boolean(change?.changed1d),
    changed5d: Boolean(change?.changed5d),
    fromArchive: false,
  };
}

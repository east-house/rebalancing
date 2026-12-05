/**
 * Trading report rules: how the market report's state, events and leaders translate into trading
 * conditions. The market report describes the market; everything here is a rule-based condition
 * the reader applies, never a buy or sell recommendation. No dates are read or converted — the
 * trade date is the bundle's existing `tradeDate`.
 */
import type { MarketReportBundle, MarketReportRow, TradingContext } from "../../api/marketReports";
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
}

/** Top groups that supply candidates: the three strongest sectors and three strongest themes. */
export const CANDIDATE_GROUP_RANKS = 3;

function groupRanks(report: MarketReportBundle): (scope: string, group: string) => number {
  const ranks = new Map<string, number>();
  for (const row of report.sectors) ranks.set(`sector:${str(row, "sector")}`, num(row, "rank") ?? Infinity);
  for (const row of report.themes) ranks.set(`theme:${str(row, "theme")}`, num(row, "rank") ?? Infinity);
  return (scope, group) => ranks.get(`${scope}:${group}`) ?? Infinity;
}

function warningsFor(report: MarketReportBundle, ticker: string, theme: string | null): string[] {
  const warnings: string[] = [];
  const earnings = eventRisks(report).find((risk) => risk.kind === "실적" && risk.symbol === ticker);
  if (earnings) warnings.push(`매매일 실적 발표(${earnings.time ?? "시각 미정"})`);
  const move = theme ? (report.tradingContext?.themeMoves ?? []).find((item) => item.theme === theme) : undefined;
  if (move?.cause === "원인 미확인") warnings.push("테마 급변 원인 미확인");
  return warnings;
}

const SETUP_ORDER: Setup[] = ["돌파", "눌림 매수", "추세 추종", "전환 관찰", "추격 금지", "제외"];

/** Leaders of the top sectors and themes plus the top themes' proxy ETFs, best setups first. */
export function swingCandidates(report: MarketReportBundle, topRanks = CANDIDATE_GROUP_RANKS): SwingCandidate[] {
  const rankOf = groupRanks(report);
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
    stocks.push({
      key: `stock-${ticker}`, kind: "종목", ticker, name: str(row, "name") || ticker,
      group: str(row, "group_display") || group, groupRank: rank, phase, ...setupOf(phase),
      return20d: num(row, "return_20d"), volumeRatio: num(row, "volume_ratio_20"),
      warnings: warningsFor(report, ticker, scope === "theme" ? group : null),
    });
  }
  const etfs: SwingCandidate[] = report.themes
    .filter((row) => (num(row, "rank") ?? Infinity) <= topRanks && str(row, "proxy"))
    .map((row) => {
      const phase = str(row, "proxy_phase");
      return {
        key: `etf-${str(row, "proxy")}`, kind: "ETF" as const, ticker: str(row, "proxy"), name: `${str(row, "theme")} 대표 ETF`,
        group: str(row, "theme"), groupRank: num(row, "rank") ?? Infinity, phase, ...setupOf(phase),
        return20d: num(row, "return_20d"), volumeRatio: null,
        warnings: warningsFor(report, str(row, "proxy"), str(row, "theme")),
      };
    });
  return [...stocks, ...etfs].sort((a, b) => SETUP_ORDER.indexOf(a.setup) - SETUP_ORDER.indexOf(b.setup) || a.groupRank - b.groupRank);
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

export interface StateChangeView { current: string; previous1d: string | null; previous5d: string | null; changed1d: boolean; changed5d: boolean }

/** State now and by the same rules one and five sessions earlier, in display terms. */
export function stateChange(report: MarketReportBundle): StateChangeView {
  const change = report.tradingContext?.stateChange;
  const current = str(report.summary.state, "state");
  const term = (value: string | null | undefined) => (value ? phaseTerm(value) : null);
  return {
    current,
    previous1d: term(change?.previous1d),
    previous5d: term(change?.previous5d),
    changed1d: Boolean(change?.changed1d),
    changed5d: Boolean(change?.changed5d),
  };
}

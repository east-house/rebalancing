/**
 * Display terms for labels the report pipeline writes into its data.
 *
 * The pipeline's labels (and every published report) stay as they are; the site shows the
 * wording used by brokerages and financial media instead. One table, applied where report data
 * enters the site (API loader and prerender), so every page shows the same term.
 */
import type { MarketReportBundle, MarketReportIndexItem, MarketReportRow } from "../api/marketReports";

/** Trend phases (chart_phase) and the market states that share their names. */
export const PHASE_TERMS: Record<string, string> = {
  "기반 형성": "바닥 다지기",
  "반등 시도": "기술적 반등",
  "회복 시도": "기술적 반등",
  "상승 전환": "추세 전환",
  "돌파 초기": "고점 돌파",
  "추세 진행": "상승 추세",
  "상승 중 눌림": "눌림목",
  "과열 상승": "과열",
};

/** Leader cells when no stock met the leader condition. */
export const NO_LEADER_TERM = "조건 충족 종목 없음";
const LEADER_TERMS: Record<string, string> = { "강세 종목 없음": NO_LEADER_TERM };

/** Whether the related theme's price reflected a news topic (price_confirmation prefix). */
export const REFLECTION_TERMS: Record<string, string> = {
  "확인": "주가 반영",
  "부분 확인": "일부 반영",
  "미확인": "미반영",
  "시장 반응": "지수 반응",
};

/**
 * Macro driver → asset reaction (transmissions.confirmation), said against the "통상 패턴" line
 * shown beside it, so the reader knows what was compared with what.
 */
const REACTION_TERMS: Record<string, string> = {
  "일치": "통상 패턴과 같음",
  "반대 반응": "통상 패턴과 반대",
  "부분 확인": "일부만 같음",
  "확산 없음": "확산 안 됨",
  "가격 반응 미약": "반응 거의 없음",
  "변화 미미": "판정 안 함(변화 작음)",
  "시점 불일치": "판정 안 함(날짜 다름)",
};

export const phaseTerm = (value: string): string => PHASE_TERMS[value] ?? value;

function reflectionTerm(value: string): string {
  const index = value.indexOf(":");
  const label = (index >= 0 ? value.slice(0, index) : value).trim();
  const term = REFLECTION_TERMS[label];
  return term ? `${term}${index >= 0 ? value.slice(index) : ""}` : value;
}

const PHASE_KEYS = new Set(["chart_phase", "leader_phase", "proxy_phase", "state", "phase"]);

/** Same row with display terms; other fields and every number are untouched. */
export function displayRow(row: MarketReportRow): MarketReportRow {
  const result: MarketReportRow = { ...row };
  for (const [key, value] of Object.entries(row)) {
    if (typeof value !== "string") continue;
    if (PHASE_KEYS.has(key)) result[key] = phaseTerm(value);
    else if (key === "leader" || key === "company_ticker") result[key] = LEADER_TERMS[value] ?? value;
    else if (key === "price_confirmation") result[key] = reflectionTerm(value);
  }
  return result;
}

const rows = (list: MarketReportRow[] | undefined) => list?.map(displayRow);

export function displayBundle(bundle: MarketReportBundle): MarketReportBundle {
  return {
    ...bundle,
    summary: {
      state: displayRow(bundle.summary.state),
      topSector: bundle.summary.topSector && displayRow(bundle.summary.topSector),
      weakestSector: bundle.summary.weakestSector && displayRow(bundle.summary.weakestSector),
      topTheme: bundle.summary.topTheme && displayRow(bundle.summary.topTheme),
    },
    indices: rows(bundle.indices) ?? [],
    risks: rows(bundle.risks) ?? [],
    sectors: rows(bundle.sectors) ?? [],
    themes: rows(bundle.themes) ?? [],
    leaders: rows(bundle.leaders) ?? [],
    newsClusters: rows(bundle.newsClusters),
    transmissions: bundle.transmissions?.map((row) => ({
      ...row,
      ...(typeof row.confirmation === "string" ? { confirmation: REACTION_TERMS[row.confirmation] ?? row.confirmation } : {}),
    })),
  };
}

export function displayIndexItem(item: MarketReportIndexItem): MarketReportIndexItem {
  return { ...item, state: phaseTerm(item.state) };
}

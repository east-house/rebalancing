/** Value formatting shared by the market report sections. No dates are converted: koreanDate only re-punctuates. */
import type { MarketReportRow } from "../../api/marketReports";
import { phaseTerm } from "../../lib/marketTerms";

export function number(row: MarketReportRow | null | undefined, key: string): number | null {
  const value = row?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function text(row: MarketReportRow | null | undefined, key: string, fallback = "—"): string {
  const value = row?.[key];
  return typeof value === "string" && value ? value : fallback;
}

export function pct(value: number | null, digits = 1): string {
  if (value === null) return "—";
  return `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value * 100).toFixed(digits)}%`;
}

export function fixed(value: number | null, digits = 2): string {
  return value === null ? "—" : value.toFixed(digits);
}

export function koreanDate(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}/.test(value)) return "—";
  const [year, month, day] = value.slice(0, 10).split("-");
  return `${year}.${month}.${day}`;
}

// Display terms (marketTerms.PHASE_TERMS); pipeline names are mapped before the page sees them.
const CAUTION_PHASES = new Set(["과열", "하락 추세", "추세 이탈"]);
const POSITIVE_PHASES = new Set(["고점 돌파", "상승 추세", "추세 전환"]);

export function phaseClass(phase: string): string {
  const term = phaseTerm(phase);
  if (CAUTION_PHASES.has(term)) return "is-caution";
  if (POSITIVE_PHASES.has(term)) return "is-positive";
  return "";
}

export const CHART_PHASES = [
  { name: "하락 추세", description: "장기선 아래·단기선 약세" },
  { name: "추세 이탈", description: "상승 구조에서 50일선 아래로 이탈" },
  { name: "바닥 다지기", description: "장기선 아래에서 방향 탐색" },
  { name: "기술적 반등", description: "200일선 위로 복귀 시도" },
  { name: "추세 전환", description: "중·장기선이 회복되는 구간" },
  { name: "고점 돌파", description: "55일 고점 부근의 초기 돌파" },
  { name: "상승 추세", description: "20·50·200일선 정배열" },
  { name: "눌림목", description: "정배열 안에서 단기 조정" },
  { name: "과열", description: "이격도 과다 또는 RSI 75 이상" },
] as const;

/** Pipeline text writes negatives with a hyphen ("-0.01%p"); the page uses the minus sign everywhere. */
export function minusSigns(value: string): string {
  return value.replace(/(^|[\s(:])-(?=\d)/g, "$1−");
}

/** "+0.06%p" / "−0.10%p": every change on the page carries its sign as text. */
export function signedChange(value: number | null, unit: string, digits = 2): string {
  if (value === null) return "—";
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";
  return `${sign}${Math.abs(value).toLocaleString("ko-KR", { minimumFractionDigits: digits, maximumFractionDigits: digits })}${unit}`;
}

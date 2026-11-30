/**
 * The report's four macro axes under the names the site uses. The pipeline names them after what
 * it measures (성장, 금리·유동성, 위험선호); the site names them by what the reader checks.
 * Data and statuses are unchanged.
 */
import type { MarketReportBundle, MarketReportRow } from "../../api/marketReports";

/** Pipeline axis → display name (위험 신호 is an earlier name of 위험선호). */
const AXIS_TERMS: Record<string, string> = {
  성장: "경기",
  물가: "물가",
  "금리·유동성": "금리·달러",
  위험선호: "투자심리",
  "위험 신호": "투자심리",
};

/** Words in the pipeline's evidence that the rest of the page names differently. */
const EVIDENCE_TERMS: Array<[string, string]> = [["중기 상승 참여도", "50일선 위 종목 비율"]];

const INFLATION_SERIES: Array<[string, string]> = [["CPIAUCSL", "CPI"], ["CPILFESL", "근원 CPI"], ["PCEPI", "PCE"]];

const str = (row: MarketReportRow | undefined, key: string): string => {
  const value = row?.[key];
  return value === null || value === undefined ? "" : String(value).trim();
};
const num = (row: MarketReportRow | undefined, key: string): number | null => {
  const value = row?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
};

export const axisName = (axis: string): string => AXIS_TERMS[axis] ?? axis;

/** The inflation axis only states its rule; show the year-over-year numbers it is judged on. */
function inflationEvidence(report: MarketReportBundle): string {
  return INFLATION_SERIES.flatMap(([series, name]) => {
    const row = report.macro.find((item) => str(item, "series") === series);
    const value = num(row, "value");
    if (value === null) return [];
    const change = num(row, "change");
    const delta = change === null ? "" : `(직전 대비 ${change > 0 ? "+" : change < 0 ? "−" : ""}${Math.abs(change).toFixed(2)}%p)`;
    return [`${name} ${value.toFixed(2)}%${delta}`];
  }).join(", ");
}

export function axisEvidence(row: MarketReportRow, report: MarketReportBundle): string {
  if (str(row, "axis") === "물가") {
    const numbers = inflationEvidence(report);
    if (numbers) return `전년비 ${numbers}`;
  }
  return EVIDENCE_TERMS.reduce((text, [from, to]) => text.split(from).join(to), str(row, "evidence"));
}

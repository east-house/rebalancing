import type { MarketReportRow } from "../../api/marketReports";

export function rowText(row: MarketReportRow | null | undefined, key: string, fallback = "—"): string {
  const value = row?.[key];
  return value === null || value === undefined || value === "" ? fallback : String(value);
}

export function rowNumber(row: MarketReportRow | null | undefined, key: string): number | null {
  const value = row?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Event time exactly as the market page shows it (US Eastern clock text from the report, not converted). */
export function eventTimeText(row: MarketReportRow): string {
  return rowText(row, "event_time").replace("T", " ").slice(0, 16);
}

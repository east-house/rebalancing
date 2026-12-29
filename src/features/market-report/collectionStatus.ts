/**
 * Whether an empty schedule means "nothing scheduled" or "could not be collected", from the
 * collection results the report itself carries (quality.earnings, quality.calendars).
 */
import type { MarketReportBundle } from "../../api/marketReports";

export const CALENDAR_LINKS = {
  bls: { href: "https://www.bls.gov/schedule/", label: "미국 노동통계국(BLS) 일정" },
  bea: { href: "https://www.bea.gov/news/schedule", label: "미국 경제분석국(BEA) 일정" },
  earnings: { href: "https://www.nasdaq.com/market-activity/earnings", label: "Nasdaq 실적 일정" },
} as const;

const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" ? value as Record<string, unknown> : {});

/** A release calendar that returned an error and had no substitute list. */
export function eventsFailed(report: MarketReportBundle): boolean {
  const calendars = record(record(report.quality).calendars);
  return Object.values(calendars).some((value) => {
    const calendar = record(value);
    return Boolean(calendar.error) && calendar.fallback_used !== true;
  });
}

/** The confirmed calendar did not answer, so the list holds dates estimated from past SEC filings. */
export function earningsEstimated(report: MarketReportBundle): boolean {
  return record(record(report.quality).earnings).estimated === true;
}

export function earningsFailed(report: MarketReportBundle): boolean {
  return record(record(report.quality).earnings).ok === false;
}

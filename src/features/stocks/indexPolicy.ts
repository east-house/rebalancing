import type { InstrumentRecord, SiteSnapshot } from "./siteSnapshot";

/**
 * Search-exposure filter for the per-ticker pages. Pages that fail it stay reachable for visitors
 * but carry `noindex,follow` and are left out of sitemap.xml, so search engines (and AdSense
 * review) see only pages with enough original record to be useful. Adjust the numbers here.
 *
 * Recency is counted in published reports, not calendar days, so no date arithmetic is involved.
 */
export interface IndexPolicy {
  /** Stocks: minimum number of reports that selected the stock as a sector/theme leader. */
  minLeaderships: number;
  /** Indices and ETFs: minimum number of daily closes recorded in the report tables. */
  minQuoteRecords: number;
  /** All tickers: the latest record must be within this many of the newest reports. */
  recentReports: number;
}

export const INDEX_POLICY: IndexPolicy = { minLeaderships: 3, minQuoteRecords: 20, recentReports: 40 };

export interface IndexDecision {
  indexable: boolean;
  /** Plain-language reason, shown in build output. */
  reason: string;
}

export function indexDecision(item: InstrumentRecord, snapshot: Pick<SiteSnapshot, "reports">, policy: IndexPolicy = INDEX_POLICY): IndexDecision {
  const recent = new Set(snapshot.reports.slice(0, policy.recentReports).map((report) => report.displayDate));
  const latest = [item.leaderships[0]?.date, item.quotes[0]?.date].filter((date): date is string => Boolean(date)).sort().pop();
  if (!latest || !recent.has(latest)) return { indexable: false, reason: `최근 ${policy.recentReports}개 리포트에 기록 없음` };
  if (item.leaderships.length >= policy.minLeaderships) return { indexable: true, reason: `대장주 선정 ${item.leaderships.length}회` };
  if (item.kind !== "stock" && item.quotes.length >= policy.minQuoteRecords) return { indexable: true, reason: `종가 기록 ${item.quotes.length}일` };
  return item.kind === "stock"
    ? { indexable: false, reason: `대장주 선정 ${item.leaderships.length}회(기준 ${policy.minLeaderships}회 미만)` }
    : { indexable: false, reason: `종가 기록 ${item.quotes.length}일(기준 ${policy.minQuoteRecords}일 미만)` };
}

import { useEffect, useState } from "react";

import {
  loadMarketReport,
  loadMarketReportIndex,
  reportsAvailableForKoreaDate,
  type MarketReportBundle,
  type MarketReportIndex,
  type MarketReportIndexItem,
} from "../../api/marketReports";

/**
 * The report the market page would open by default, chosen with the same rule
 * (selectReportForKoreaDate, i.e. the first of reportsAvailableForKoreaDate). `previous` is the
 * next entry in that same list, for "what changed" comparisons. Used by the home and calendar pages.
 */
export function useLatestMarketReport(now?: Date) {
  return useMarketReportFor(now);
}

/**
 * Like useLatestMarketReport, but opens `date` instead when it is one of the reports the market
 * page itself would list (reportsAvailableForKoreaDate); any other date falls back to the default.
 * `available` is that list, newest first, for an archive.
 */
export function useMarketReportFor(now?: Date, date?: string) {
  const [available, setAvailable] = useState<MarketReportIndexItem[]>([]);
  const [index, setIndex] = useState<MarketReportIndex | null>(null);
  const [report, setReport] = useState<MarketReportBundle | null>(null);
  const [previous, setPrevious] = useState<MarketReportIndexItem | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    setLoading(true);
    (async () => {
      try {
        const list = await loadMarketReportIndex();
        if (!active) return;
        setIndex(list);
        const reports = reportsAvailableForKoreaDate(list.reports, now ?? new Date());
        setAvailable(reports);
        const at = Math.max(0, date ? reports.findIndex((entry) => entry.displayDate === date) : 0);
        const [item, before] = [reports[at], reports[at + 1]];
        if (!item) return;
        setPrevious(before ?? null);
        const value = await loadMarketReport(item.displayDate, list.releaseId);
        if (active) setReport(value);
      } catch (reason) {
        if (active) setError(reason instanceof Error ? reason.message : "시장 리포트를 불러오지 못했습니다.");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [now, date]);
  return { index, report, previous, error, loading, available };
}

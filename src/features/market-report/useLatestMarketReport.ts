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
  const [index, setIndex] = useState<MarketReportIndex | null>(null);
  const [report, setReport] = useState<MarketReportBundle | null>(null);
  const [previous, setPrevious] = useState<MarketReportIndexItem | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const list = await loadMarketReportIndex();
        if (!active) return;
        setIndex(list);
        const [item, before] = reportsAvailableForKoreaDate(list.reports, now ?? new Date());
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
  }, [now]);
  return { index, report, previous, error, loading };
}

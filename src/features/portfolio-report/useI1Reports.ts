import { useEffect, useState } from "react";

import { loadPortfolioReport, loadPortfolioReportIndex, type PortfolioReportPayload } from "../../api/portfolioReport";
import { previousReportDate } from "./i1Signal";

export interface I1Reports { current: PortfolioReportPayload | null; previous: PortfolioReportPayload | null; error: string }

/**
 * The I1 report and the one before it: the latest, or for a dated trading report the I1 report of
 * exactly that Korean report date (no fallback to another date). A failure only hides this card.
 */
export function useI1Reports(date?: string): I1Reports {
  const [state, setState] = useState<I1Reports>({ current: null, previous: null, error: "" });
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const index = await loadPortfolioReportIndex();
        if (date && !index.reports.some((item) => item.reportDate === date)) throw new Error(`${date} 보고일의 I1 리포트가 없습니다.`);
        const current = await loadPortfolioReport(date ?? "latest", index.releaseId);
        const before = previousReportDate(index.reports, current.report_date_kst);
        if (active) setState({ current, previous: null, error: "" });
        const previous = before ? await loadPortfolioReport(before, index.releaseId).catch(() => null) : null;
        if (active && previous) setState({ current, previous, error: "" });
      } catch (reason) {
        if (active) setState({ current: null, previous: null, error: reason instanceof Error ? reason.message : "I1 리포트를 불러오지 못했습니다." });
      }
    })();
    return () => { active = false; };
  }, [date]);
  return state;
}

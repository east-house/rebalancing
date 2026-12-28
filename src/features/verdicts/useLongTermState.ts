import { useEffect, useState } from "react";

import { loadPortfolioReport } from "../../api/portfolioReport";
import { i1Term } from "../portfolio-report/i1Signal";

export interface LongTermState { state: string; ivvVs200: number | null; marketDate: string }

/**
 * The long-term market state of the latest I1 report, or of exactly `date`; null when unavailable.
 * The I1 report is large, so pages ask for it (`enabled`) only after their own report is shown.
 */
export function useLongTermState(enabled: boolean, date?: string): { value: LongTermState | null; loading: boolean } {
  const [result, setResult] = useState<{ value: LongTermState | null; loading: boolean }>({ value: null, loading: true });
  useEffect(() => {
    let active = true;
    setResult({ value: null, loading: true });
    if (!enabled) return;
    (async () => {
      try {
        const report = await loadPortfolioReport(date ?? "latest");
        const gap = report.market.ivv_vs_sma_200;
        const value = { state: i1Term(report.market.state), ivvVs200: Number.isFinite(gap) ? gap : null, marketDate: report.signal_market_date };
        if (active) setResult({ value, loading: false });
      } catch {
        // The table says "자료 없음" for this row; the other rows still show.
        if (active) setResult({ value: null, loading: false });
      }
    })();
    return () => { active = false; };
  }, [enabled, date]);
  return result;
}

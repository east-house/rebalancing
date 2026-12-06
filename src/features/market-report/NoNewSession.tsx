import { koreanDate } from "./reportFormat";

interface ReportDates { displayDate: string; marketDate: string }

/**
 * The report published just before `report` in `reports` (any order) when both cover the same US
 * session: the US market was closed in between (e.g. Thanksgiving, Labor Day), so no new session
 * exists. Uses the published dates as they are; nothing is converted or reselected.
 */
export function sameSessionBefore(report: ReportDates, reports: readonly ReportDates[]): ReportDates | null {
  const earlier = reports.filter((item) => item.displayDate < report.displayDate)
    .sort((a, b) => b.displayDate.localeCompare(a.displayDate))[0];
  return earlier && earlier.marketDate === report.marketDate ? earlier : null;
}

/** 휴장 안내: shown on a report whose US session is the same as the previous report's. */
export default function NoNewSession({ report, reports, className = "" }: { report: ReportDates; reports: readonly ReportDates[]; className?: string }) {
  const previous = sameSessionBefore(report, reports);
  if (!previous) return null;
  return (
    <p role="note" className={className}>
      <strong>미국 증시 휴장 · 새 거래일 없음.</strong> 직전 거래일 이후 미국 증시가 열리지 않아, 이 리포트는 {koreanDate(previous.displayDate)} 리포트와 같은 미국장 {koreanDate(report.marketDate)} 종가를 기준으로 합니다.
    </p>
  );
}

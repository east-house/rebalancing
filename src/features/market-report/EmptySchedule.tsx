import type { MarketReportBundle } from "../../api/marketReports";
import { scheduledEarnings } from "./summaryRules";
import { CALENDAR_LINKS, earningsEstimated, earningsFailed, eventsFailed } from "./collectionStatus";

function SourceLinks({ sources }: { sources: Array<{ href: string; label: string }> }) {
  return <>{sources.map((source, index) => <span key={source.href}>{index > 0 && " · "}<a href={source.href} target="_blank" rel="noreferrer">{source.label}</a></span>)}</>;
}

/** Text for an empty list of official releases: not collected, or none in the period. */
export function EmptyEvents({ report }: { report: MarketReportBundle }) {
  if (!eventsFailed(report)) return <>리포트 기간에 예정된 공식 발표가 없습니다.</>;
  return <>일정을 가져오지 못했습니다. 공식 달력에서 확인하세요: <SourceLinks sources={[CALENDAR_LINKS.bls, CALENDAR_LINKS.bea]} /></>;
}

/** Shown above a list of estimated dates; nothing for a confirmed one. */
export function EstimatedEarningsNote({ report }: { report: MarketReportBundle }) {
  if (!earningsEstimated(report) || !scheduledEarnings(report).length) return null;
  return <p className="mt-0 mb-2 text-xs text-muted-foreground">확정 일정을 받지 못해 S&amp;P 500 회사가 52주 전 실적을 발표한 날(미국 SEC 공시)로 예상한 날짜입니다. 실제 날짜와 다를 수 있어 매매 판단에는 쓰지 않습니다. 확정일: <SourceLinks sources={[CALENDAR_LINKS.earnings]} /></p>;
}

export function EmptyEarnings({ report }: { report: MarketReportBundle }) {
  if (earningsFailed(report)) return <>실적 일정을 가져오지 못했습니다. 원문에서 확인하세요: <SourceLinks sources={[CALENDAR_LINKS.earnings]} /></>;
  if (earningsEstimated(report)) return <>확정 일정을 받지 못했습니다. 지난 공시로 예상하면 다음 5거래일 안에 발표할 S&amp;P 500 회사는 없습니다. 확정일은 원문에서 확인하세요: <SourceLinks sources={[CALENDAR_LINKS.earnings]} /></>;
  return <>{report.earnings ? "다음 5거래일 안에 예정된 대상 종목 실적 발표가 없습니다." : "이 리포트에는 실적 일정이 수집되지 않았습니다."}</>;
}

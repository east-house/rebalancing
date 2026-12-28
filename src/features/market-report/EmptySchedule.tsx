import type { MarketReportBundle } from "../../api/marketReports";
import { CALENDAR_LINKS, earningsFailed, eventsFailed } from "./collectionStatus";

function SourceLinks({ sources }: { sources: Array<{ href: string; label: string }> }) {
  return <>{sources.map((source, index) => <span key={source.href}>{index > 0 && " · "}<a href={source.href} target="_blank" rel="noreferrer">{source.label}</a></span>)}</>;
}

/** Text for an empty list of official releases: not collected, or none in the period. */
export function EmptyEvents({ report }: { report: MarketReportBundle }) {
  if (!eventsFailed(report)) return <>리포트 기간에 예정된 공식 발표가 없습니다.</>;
  return <>일정을 가져오지 못했습니다. 공식 달력에서 확인하세요: <SourceLinks sources={[CALENDAR_LINKS.bls, CALENDAR_LINKS.bea]} /></>;
}

export function EmptyEarnings({ report }: { report: MarketReportBundle }) {
  if (earningsFailed(report)) return <>실적 일정을 가져오지 못했습니다. 원문에서 확인하세요: <SourceLinks sources={[CALENDAR_LINKS.earnings]} /></>;
  return <>{report.earnings ? "다음 5거래일 안에 예정된 대상 종목 실적 발표가 없습니다." : "이 리포트에는 실적 일정이 수집되지 않았습니다."}</>;
}

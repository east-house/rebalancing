import { CalendarDays } from "lucide-react";

import { Link } from "../../app/navigation";
import AdSlot from "../../components/AdSlot";
import AppShell, { PageHeader } from "../../components/AppShell";
import PageNotes from "../../components/PageNotes";
import { Card, CardDescription, CardHeader, CardTitle } from "../../components/ui/card";
import { PageSkeleton } from "../../components/ui/skeleton";
import { Alert } from "../../components/ui/feedback";
import { Table, TBody, THead, Td, Th, Tr } from "../../components/ui/table";
import { EmptyEvents } from "../market-report/EmptySchedule";
import { eventTimeText, rowText } from "../market-report/rowValues";
import { useLatestMarketReport } from "../market-report/useLatestMarketReport";

/** Official US release schedule collected in the latest market report. Times are shown exactly as the report has them. */
export default function CalendarPage({ now }: { now?: Date }) {
  const { report, error, loading } = useLatestMarketReport(now);
  const rows = report ? [
    ...report.todayEvents.map((row) => ({ row, kind: "해당 거래일" })),
    ...report.upcomingEvents.map((row) => ({ row, kind: "예정" })),
  ] : [];
  return (
    <AppShell current="market" footerNote="미국 공식 경제 발표 일정">
      <PageHeader scene="calendar" eyebrow="시장 · 경제 일정" title="미국 경제 발표 일정"
        description={<>최신 시장 리포트가 수집한 미국 공식 경제 발표 일정입니다. 발표 전후에는 변동성이 커질 수 있으며, 매매일 일정에 따른 대응은 <Link href="/trading">매매 리포트</Link>에서 봅니다.</>} />
      {loading && !report && <PageSkeleton label="일정을 불러오는 중입니다." blocks={["h-60"]} />}
      {error && <Alert variant="destructive" role="alert">{error}</Alert>}
      {report && <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><CalendarDays className="size-4 text-primary" />{report.displayDate} 리포트 기준 일정</CardTitle>
          <CardDescription>시간은 미 동부시간입니다. 일정은 발표 기관 사정으로 바뀔 수 있으며, 수집 범위는 리포트에 포함된 공식 일정에 한정됩니다.</CardDescription>
        </CardHeader>
        <Table minWidth={720} stack>
          <THead><Tr><Th>구분</Th><Th>미 동부시간</Th><Th>발표</Th><Th>해석 기준</Th><Th>출처</Th></Tr></THead>
          <TBody>
            {rows.map(({ row, kind }) => <Tr key={`${kind}-${eventTimeText(row)}-${rowText(row, "event")}`}>
              <Td>{kind}</Td><Td className="tabular-nums">{eventTimeText(row)}</Td><Td className="min-w-56 whitespace-normal">{rowText(row, "event")}</Td>
              <Td className="min-w-64 whitespace-normal">{rowText(row, "interpretation")}</Td>
              <Td>{rowText(row, "url", "") ? <a href={rowText(row, "url")} target="_blank" rel="noreferrer">{rowText(row, "source")}</a> : rowText(row, "source")}</Td>
            </Tr>)}
            {rows.length === 0 && <Tr><Td colSpan={5} className="text-muted-foreground"><EmptyEvents report={report} /></Td></Tr>}
          </TBody>
        </Table>
      </Card>}
      <PageNotes kind="calendar" />
      <AdSlot />
      <p className="m-0 text-sm text-muted-foreground">지표가 주식시장에 주는 영향은 <Link href="/guide/macro-indicators">금리·물가·고용 지표 가이드</Link>에서 설명합니다.</p>
    </AppShell>
  );
}

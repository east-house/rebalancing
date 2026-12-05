import { History } from "lucide-react";

import { Card, CardDescription, CardHeader, CardTitle } from "../../components/ui/card";
import { Table, TBody, THead, Td, Th, Tr } from "../../components/ui/table";
import { snapshotChanges, type DailySnapshot, type PortfolioEvent } from "./history";

const krw = (value: number) => `${Math.round(value).toLocaleString("ko-KR")}원`;
const signedKrw = (value: number) => `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(Math.round(value)).toLocaleString("ko-KR")}원`;
const DAYS_SHOWN = 30;
const EVENTS_SHOWN = 20;

/** 변경 이력: value and composition per price date, then the reader's own edits. */
export default function PortfolioHistory({ snapshots, events }: { snapshots: DailySnapshot[]; events: PortfolioEvent[] }) {
  if (!snapshots.length && !events.length) return null;
  const days = snapshots.slice(0, DAYS_SHOWN);
  return (
    <Card id="history">
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><History className="size-4 text-primary" />변경 이력</CardTitle>
        <CardDescription>이 화면을 연 날의 종가 기준 평가를 가격 날짜별로 하나씩 남깁니다(같은 날짜는 마지막 확인으로 갱신). 화면을 열지 않은 날은 기록되지 않으며, 기록은 이 브라우저에만 저장됩니다.</CardDescription>
      </CardHeader>
      {days.length > 0 && (
        <Table minWidth={640}>
          <THead><Tr><Th>가격 날짜</Th><Th className="text-right">주식 평가금액</Th><Th className="text-right">이전 기록 대비</Th><Th>변화</Th></Tr></THead>
          <TBody>{days.map((day, index) => {
            const previous = snapshots[index + 1];
            const diff = previous ? day.totalKrw - previous.totalKrw : null;
            return (
              <Tr key={day.date}>
                <Td className="tabular-nums">{day.date}</Td>
                <Td className="text-right tabular-nums">{krw(day.totalKrw)}</Td>
                <Td className={`text-right tabular-nums ${diff === null || diff === 0 ? "" : diff > 0 ? "text-buy" : "text-sell"}`}>
                  {diff === null ? "—" : <>{signedKrw(diff)}{previous && previous.totalKrw > 0 && <small className="block text-xs">{previous.date} 대비 {((diff / previous.totalKrw) * 100).toFixed(1)}%</small>}</>}
                </Td>
                <Td className="whitespace-normal text-sm">{snapshotChanges(previous, day).join(" · ")}</Td>
              </Tr>
            );
          })}</TBody>
        </Table>
      )}
      {events.length > 0 && <>
        <h3 className="m-0 mt-4 mb-2 text-sm font-bold">입력 기록</h3>
        <ul className="m-0 grid list-none gap-1 p-0 text-sm">
          {events.slice(0, EVENTS_SHOWN).map((event) => (
            <li key={`${event.at}-${event.kind}-${event.ticker ?? ""}`} className="flex flex-wrap gap-x-2">
              <time dateTime={event.at} className="text-muted-foreground tabular-nums">{new Date(event.at).toLocaleString("ko-KR", { dateStyle: "short", timeStyle: "short" })}</time>
              <strong>{event.kind}</strong><span>{event.detail}</span>
            </li>
          ))}
        </ul>
      </>}
    </Card>
  );
}

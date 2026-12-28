import { Link } from "../../app/navigation";
import { Card, CardDescription, CardHeader, CardTitle } from "../../components/ui/card";
import { Alert } from "../../components/ui/feedback";
import { Table, TBody, THead, Td, Th, Tr } from "../../components/ui/table";
import { cn } from "../../lib/utils";
import { i1Signal } from "./i1Signal";
import { monthLabel, type MonthSummary } from "./monthly";
import PortfolioEnvironmentCard from "./PortfolioEnvironmentCard";
import { cashReserveOf, type PortfolioAccount } from "./portfolioReportModel";
import PortfolioTargetsCard from "./PortfolioTargetsCard";
import type { StrategyInfo } from "./portfolioStrategies";
import { useI1Reports } from "./useI1Reports";

const money = (value: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);
const signed = (value: number) => `${value > 0 ? "+" : ""}${money(value)}`;
const pct = (value: number) => `${value >= 0 ? "+" : ""}${(value * 100).toFixed(2)}%`;
const share = (value: number) => `${(value * 100).toFixed(1)}%`;
const tone = (value: number) => (value > 0 ? "text-up" : value < 0 ? "text-down" : "");
export const monthHref = (month: string) => `/portfolio-report/${month}`;

/** 월별 성과: one row per Korean report month, each linking to its monthly report. */
export function MonthlyTable({ summaries, current }: { summaries: MonthSummary[]; current?: string }) {
  if (!summaries.length) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>월별 성과</CardTitle>
        <CardDescription>한국 보고일 기준 월입니다. 월초 자산은 전달 마지막 보고일의 총자산(첫 달은 초기 투자금)입니다.</CardDescription>
      </CardHeader>
      <Table minWidth={720} stack>
        <THead><Tr><Th>월</Th><Th>보고일</Th><Th className="text-right">월초 → 월말 총자산</Th><Th className="text-right">월간 손익</Th><Th className="text-right">수익률</Th><Th className="text-right">체결</Th></Tr></THead>
        <TBody>
          {[...summaries].reverse().map((item) => (
            <Tr key={item.month} className={cn(item.month === current && "bg-primary-soft/60")}>
              <Td><Link href={monthHref(item.month)} className="font-semibold">{monthLabel(item.month)} 보고서</Link></Td>
              <Td>{item.firstDay.reportDate} ~ {item.lastDay.reportDate}</Td>
              <Td className="text-right tabular-nums">{money(item.startEquity)} → {money(item.endEquity)}</Td>
              <Td className={cn("text-right tabular-nums", tone(item.pnl))}>{signed(item.pnl)}</Td>
              <Td className={cn("text-right tabular-nums font-semibold", tone(item.returnRate))}>{pct(item.returnRate)}</Td>
              <Td className="text-right">{item.trades.length}건</Td>
            </Tr>
          ))}
        </TBody>
      </Table>
    </Card>
  );
}

function MonthAccount({ summary }: { summary: MonthSummary }) {
  const day = summary.lastDay;
  const metric = "flex min-w-0 flex-col gap-1 rounded-md bg-muted px-3 py-2";
  return (
    <Card className="flex flex-col gap-3">
      <CardHeader className="mb-0">
        <CardTitle>③ 이달의 계좌</CardTitle>
        <CardDescription>{summary.firstDay.reportDate} ~ {summary.lastDay.reportDate} 보고서 · 월말은 미국 {day.marketDate} 종가 기준</CardDescription>
      </CardHeader>
      <dl className="m-0 grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="이달의 계좌 요약">
        <div className={metric}><dt className="text-xs text-muted-foreground">월초 총자산</dt><dd className="m-0 text-base font-semibold tabular-nums">{money(summary.startEquity)}</dd></div>
        <div className={metric}><dt className="text-xs text-muted-foreground">월말 총자산</dt><dd className="m-0 text-base font-semibold tabular-nums">{money(summary.endEquity)}</dd></div>
        <div className={metric}><dt className="text-xs text-muted-foreground">월간 손익 / 수익률</dt><dd className={cn("m-0 text-base font-semibold tabular-nums", tone(summary.pnl))}>{signed(summary.pnl)} · {pct(summary.returnRate)}</dd></div>
        <div className={metric}><dt className="text-xs text-muted-foreground">이달 체결 / 실현손익</dt><dd className="m-0 text-base font-semibold tabular-nums">{summary.trades.length}건 · {signed(summary.realizedPnl)}</dd></div>
      </dl>
      {summary.trades.length > 0 && (
        <Table minWidth={720} stack>
          <THead><Tr><Th>체결일(미국)</Th><Th>종목</Th><Th>매매</Th><Th className="text-right">수량 · 체결가</Th><Th className="text-right">실현손익</Th><Th>사유</Th></Tr></THead>
          <TBody>
            {summary.trades.map((trade) => (
              <Tr key={trade.id}>
                <Td>{trade.executionDate}</Td><Td className="font-semibold">{trade.ticker}</Td>
                <Td className={trade.side === "BUY" ? "text-buy" : "text-sell"}>{trade.side === "BUY" ? "매수" : "매도"}</Td>
                <Td className="text-right tabular-nums">{trade.shares}주 · {money(trade.price)}</Td>
                <Td className={cn("text-right", trade.side === "SELL" && tone(trade.realizedPnl))}>{trade.side === "SELL" ? signed(trade.realizedPnl) : "—"}</Td>
                <Td className="whitespace-normal">{trade.reason}</Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      )}
      <Table minWidth={620} stack>
        <THead><Tr><Th>월말 보유</Th><Th className="text-right">수량</Th><Th className="text-right">평가액</Th><Th className="text-right">비중</Th><Th className="text-right">평가손익</Th></Tr></THead>
        <TBody>
          {day.holdings.map((item) => (
            <Tr key={item.ticker}>
              <Td><strong>{item.ticker}</strong><small>{item.name}</small></Td>
              <Td className="text-right">{item.shares}주</Td>
              <Td className="text-right tabular-nums">{money(item.value)}</Td>
              <Td className="text-right tabular-nums">{share(item.value / (day.equity || 1))}</Td>
              <Td className={cn("text-right tabular-nums", tone(item.pnl))}>{signed(item.pnl)}</Td>
            </Tr>
          ))}
          <Tr className="bg-muted/60"><Td><strong>현금</strong></Td><Td className="text-right">—</Td><Td className="text-right tabular-nums">{money(day.cash)}</Td><Td className="text-right tabular-nums">{share(day.cash / (day.equity || 1))}</Td><Td className="text-right">—</Td></Tr>
        </TBody>
      </Table>
    </Card>
  );
}

type Props = { info: StrategyInfo; account: PortfolioAccount; summaries: MonthSummary[]; month: string; reserveText: string };

/** One month of C1: the environment and targets of that month's review, then the account's month. */
export default function PortfolioMonthlyReport({ info, account, summaries, month, reserveText }: Props) {
  const index = summaries.findIndex((item) => item.month === month);
  const summary = summaries[index];
  const reviewDay = summary?.review ?? summary?.firstDay ?? null;
  const reports = useI1Reports(reviewDay?.reportDate);
  if (!summary || !reviewDay) {
    return <Alert role="status">{monthLabel(month)}에는 이 계좌의 기록이 없습니다. 아래 월별 성과에서 다른 달을 고르세요.</Alert>;
  }
  const signal = reports.current ? i1Signal(reports.current, reports.previous) : null;
  const before = summaries[index - 1], after = summaries[index + 1];
  return (
    <>
      <nav aria-label="월간 보고서 이동" className="flex flex-wrap items-center gap-3 text-sm">
        {before && <Link href={monthHref(before.month)}>← {monthLabel(before.month)}</Link>}
        <Link href="/portfolio-report">최신 리포트</Link>
        {after && <Link href={monthHref(after.month)}>{monthLabel(after.month)} →</Link>}
      </nav>
      {!summary.review && <p className="m-0 text-sm text-muted-foreground">이달에는 새 주문이 없었습니다. 아래 ①·②는 이달 첫 보고일 기준입니다.</p>}
      <PortfolioEnvironmentCard title="① 이달의 환경" info={info} signal={signal} signalError={reports.error} day={reviewDay} reserveText={reserveText} />
      <PortfolioTargetsCard title="② 이달의 매매 대상" strategy="c1" signal={signal} day={reviewDay} cashReserve={cashReserveOf(account)} />
      <MonthAccount summary={summary} />
    </>
  );
}

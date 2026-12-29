import RecentRows from "../../components/RecentRows";
import { Card, CardDescription, CardHeader, CardTitle } from "../../components/ui/card";
import { Table, TBody, Td, Th, THead, Tr } from "../../components/ui/table";
import type { DividendCredit } from "./portfolioReportModel";

const usd = (value: number, digits = 2) => `$${value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;

/** Dividends the C1 account has credited up to the shown report, newest first. */
export default function DividendCard({ credits }: { credits: DividendCredit[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>배당 내역</CardTitle>
        <CardDescription>배당락일 전날 종가에 보유한 수량만큼, 배당락일이 지난 첫 보고서에서 현금에 더합니다. 받은 금액은 미국 원천징수 세금 15%를 뺀 금액이며, 실제 입금일은 이보다 늦습니다.</CardDescription>
      </CardHeader>
      {!credits.length ? <p className="m-0 text-sm text-muted-foreground">이 보고서까지 반영한 배당이 없습니다.</p> : (
        <RecentRows items={credits} noun="배당">{(rows) => <Table minWidth={760} stack>
          <THead><Tr><Th>종목</Th><Th>배당락일</Th><Th className="text-right">보유 수량</Th><Th className="text-right">1주당 배당</Th><Th className="text-right">세전 금액</Th><Th className="text-right">세금(15%)</Th><Th className="text-right">받은 금액</Th><Th>반영한 보고서</Th></Tr></THead>
          <TBody>{rows.map((item) => (
            <Tr key={item.id}>
              <Td><strong>{item.ticker}</strong><small>{item.name}</small></Td>
              <Td>{item.exDate}</Td>
              <Td className="text-right">{item.shares}주</Td>
              <Td className="text-right">{usd(item.amount, 3)}</Td>
              <Td className="text-right">{usd(item.cash + (item.tax ?? 0))}</Td>
              <Td className="text-right">{item.tax === undefined ? "다음 보고서에서 차감" : `−${usd(item.tax)}`}</Td>
              <Td className="text-right font-semibold text-up">+{usd(item.cash)}</Td>
              <Td>{item.reportDate}</Td>
            </Tr>
          ))}</TBody>
        </Table>}</RecentRows>
      )}
    </Card>
  );
}

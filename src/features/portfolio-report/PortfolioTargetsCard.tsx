import { Card, CardDescription, CardHeader, CardTitle } from "../../components/ui/card";
import { Badge } from "../../components/ui/feedback";
import { Table, TBody, THead, Td, Th, Tr } from "../../components/ui/table";
import { cn } from "../../lib/utils";
import { koreanDate } from "../market-report/reportFormat";
import type { I1Signal } from "./i1Signal";
import type { AccountDay } from "./portfolioReportModel";
import { accountTargets, signalTargets, type TargetRow } from "./portfolioTargets";
import type { StrategyId } from "./portfolioStrategies";
import { I1Rules, StrategyRules } from "./StrategyRules";
import { isUnclassified, sectorText, themeText, UNCLASSIFIED_HELP } from "./strategyLabels";

type Props = {
  strategy: StrategyId;
  signal: I1Signal | null;
  day: AccountDay | null;
  cashReserve: number;
  title?: string;
};

const share = (value: number) => `${(value * 100).toFixed(1)}%`;
const KIND_TEXT = { core: "시장 ETF(코어)", cash: "현금 대체(단기국채 ETF)" } as const;

function sourceText(strategy: StrategyId, signal: I1Signal | null, day: AccountDay | null): string {
  if (day?.pending) return `${koreanDate(day.pending.reportDate)} 보고서가 정한 새 목표입니다. 아래 대기 주문으로 맞춥니다.`;
  if (day) return `계좌가 지금 따르는 목표입니다${day.selectionReportDate ? ` (${koreanDate(day.selectionReportDate)} 보고서에서 정함)` : ""}.`;
  if (!signal) return "목표 구성을 확인하고 있습니다.";
  const weights = strategy === "i1" ? "" : " 개별 종목 비중은 계좌를 시작할 때 하프 켈리로 정합니다.";
  return `${koreanDate(signal.reportDate)} I1 보고서가 고른 종목입니다.${weights}`;
}

function changeText(signal: I1Signal | null): string | null {
  if (!signal?.hasPrevious) return null;
  const parts = [signal.added.length ? `편입 ${signal.added.join(", ")}` : "", signal.removed.length ? `편출 ${signal.removed.join(", ")}` : ""].filter(Boolean);
  return parts.join(" · ") || "직전 I1 보고서와 구성 같음";
}

function Row({ row }: { row: TargetRow }) {
  const group = row.kind === "stock" ? sectorText(row.sector ?? "") : KIND_TEXT[row.kind];
  return (
    <Tr className={cn(row.leaving && "text-muted-foreground")}>
      <Td>
        <strong>{row.ticker}</strong>
        {row.isNew && <Badge variant="buy" className="ml-1">신규</Badge>}
        {row.leaving && <Badge className="ml-1">편출</Badge>}
        <small className="block text-xs text-muted-foreground">{row.name}</small>
      </Td>
      <Td title={row.kind === "stock" && isUnclassified(row.sector ?? "") ? UNCLASSIFIED_HELP : undefined}>
        {group}{row.theme && <small>{themeText(row.theme)}</small>}
      </Td>
      <Td className="text-right">{row.rank ? `${row.rank}위` : "—"}</Td>
      <Td className="text-right tabular-nums">{row.weight === null ? "계좌 시작 시 계산" : share(row.weight)}</Td>
      <Td className="min-w-56 whitespace-normal">{row.status}</Td>
    </Tr>
  );
}

/** ② 매매 대상: the method's target names and weights, with what the account does with each. */
export default function PortfolioTargetsCard({ strategy, signal, day, cashReserve, title = "② 매매 대상" }: Props) {
  const rows = day ? accountTargets(day, strategy === "h2b" ? null : signal) : signal ? signalTargets(signal, strategy) : [];
  const changes = strategy === "h2b" ? null : changeText(signal);
  return (
    <Card className="flex flex-col gap-3">
      <CardHeader className="mb-0">
        <CardTitle>{title}</CardTitle>
        <CardDescription>{sourceText(strategy, signal, day)}</CardDescription>
      </CardHeader>
      {changes && <p className="m-0 text-sm"><Badge variant="primary" className="mr-2">{changes}</Badge>최신 I1 보고서 기준</p>}
      {rows.length > 0 && (
        <Table minWidth={760} stack>
          <THead><Tr><Th>종목</Th><Th>구분</Th><Th className="text-right">순위</Th><Th className="text-right">목표 비중</Th><Th>계좌에서</Th></Tr></THead>
          <TBody>{rows.map((row) => <Row key={row.ticker} row={row} />)}</TBody>
        </Table>
      )}
      {rows.some((row) => row.kind === "stock" && isUnclassified(row.sector ?? "")) && <p className="m-0 text-xs text-muted-foreground">미분류: {UNCLASSIFIED_HELP}</p>}
      {day?.explanation && day.explanation.length > 0 && (
        <div className="flex flex-col gap-1 text-sm">
          <strong>이 보고일의 계좌 판단</strong>
          <ul className="m-0 list-disc pl-5">{day.explanation.map((text) => <li key={text}>{text}</li>)}</ul>
        </div>
      )}
      {signal && signal.candidates.length > 0 && (
        <p className="m-0 text-sm text-muted-foreground">다음 순위 후보: {signal.candidates.map((item) => `${item.rank}위 ${item.ticker}`).join(", ")}</p>
      )}
      <StrategyRules strategy={strategy} cashReserve={cashReserve} />
      <I1Rules strategy={strategy} />
    </Card>
  );
}

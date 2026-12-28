import { Card, CardDescription, CardHeader, CardTitle } from "../../components/ui/card";
import { Alert } from "../../components/ui/feedback";
import { koreanDate, pct } from "../market-report/reportFormat";
import type { I1Signal } from "./i1Signal";
import type { AccountDay } from "./portfolioReportModel";
import { H2B_MID_DAY, type StrategyInfo } from "./portfolioStrategies";

type Props = {
  info: StrategyInfo;
  signal: I1Signal | null;
  signalError: string;
  /** The account's latest (or viewed) day; null before the account starts. */
  day: AccountDay | null;
  /** "현금 비중 40.0% (기본 설계)" for the account, or the design default before it starts. */
  reserveText: string;
  /** Heading; the monthly report names the month's environment. */
  title?: string;
};

function nextTrade(info: StrategyInfo, day: AccountDay | null): string {
  if (!day) return "계좌를 시작하면 시작 보고서의 목표대로 다음 미국 거래일 종가에 삽니다.";
  if (day.pending) return `${day.pending.reason} · 미국 ${day.pending.signalDate} 종가로 판단, 미국 ${day.pending.executionDate} 종가에 체결`;
  const mid = info.id === "h2b" ? ` 월중 묶음은 미국장 ${H2B_MID_DAY}일 이전 마지막 거래일 종가를 기준으로 하는 보고서에서 다시 봅니다.` : "";
  return `대기 주문 없음 · 보유를 유지합니다. 매월 첫 한국 평일 보고서에서 종목과 비중을 다시 봅니다.${mid}`;
}

/** ① 현재 환경: the latest I1 report the methods read, the method's own rule and the next trade. */
export default function PortfolioEnvironmentCard({ info, signal, signalError, day, reserveText, title = "① 현재 환경" }: Props) {
  const behind = signal && day && day.reportDate < signal.reportDate;
  return (
    <Card className="flex flex-col gap-3">
      <CardHeader className="mb-0">
        <CardTitle>{title}</CardTitle>
        <CardDescription>
          {signal
            ? `${koreanDate(signal.reportDate)} I1 보고서 · 미국장 ${koreanDate(signal.signalDate)} 종가 기준`
            : "I1 보고서를 확인하고 있습니다."}
          {behind ? ` · 계좌는 ${koreanDate(day.reportDate)} 보고서까지 반영됨` : ""}
        </CardDescription>
      </CardHeader>
      {signalError && <Alert role="status">I1 보고서를 불러오지 못했습니다: {signalError}</Alert>}
      {signal?.stalePreview && <Alert variant="warning">최신 시장 자료가 반영되기 전의 미리보기입니다.</Alert>}
      <dl className="m-0 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="flex flex-col gap-1 rounded-md bg-muted px-3 py-2">
          <dt className="text-xs text-muted-foreground">시장 판단 (I1)</dt>
          <dd className="m-0 text-base font-semibold">{signal?.marketState ?? "—"}</dd>
          {signal?.ivvVs200 != null && <dd className="m-0 text-xs text-muted-foreground">S&amp;P 500 ETF(IVV) 200일선 대비 {pct(signal.ivvVs200)}</dd>}
        </div>
        <div className="flex flex-col gap-1 rounded-md bg-muted px-3 py-2">
          <dt className="text-xs text-muted-foreground">매매법</dt>
          <dd className="m-0 text-base font-semibold">{info.title}</dd>
          <dd className="m-0 text-xs text-muted-foreground">{reserveText}</dd>
        </div>
        <div className="flex flex-col gap-1 rounded-md bg-muted px-3 py-2">
          <dt className="text-xs text-muted-foreground">다음 매매</dt>
          <dd className="m-0 text-sm font-semibold">{nextTrade(info, day)}</dd>
        </div>
      </dl>
      <p className="m-0 text-sm text-subtle-foreground">{info.summary}</p>
    </Card>
  );
}

import { AlertTriangle, Wallet } from "lucide-react";

import type { MarketReportBundle } from "../../api/marketReports";
import AppShell, { PageHeader } from "../../components/AppShell";
import PageNotes from "../../components/PageNotes";
import { Alert } from "../../components/ui/feedback";
import { PageSkeleton } from "../../components/ui/skeleton";
import { koreanDate } from "../market-report/reportFormat";
import MarketSidebar from "../market-report/MarketSidebar";
import NoNewSession from "../market-report/NoNewSession";
import { useMarketReportFor } from "../market-report/useLatestMarketReport";
import { sizeBoost } from "../swing-account/followPlan";
import SwingAccountSection, { useSwingAccount } from "../swing-account/SwingAccountSection";
import { swingPlan } from "../swing-account/swingPlan";
import MarketVerdicts from "../verdicts/MarketVerdicts";
import { useLongTermState } from "../verdicts/useLongTermState";
import EnvironmentCard from "./PhaseCard";
import TargetsCard from "./TargetsCard";
import { qualityText } from "./tradingRules";

function Quality({ report }: { report: MarketReportBundle }) {
  const flags = report.tradingContext?.qualityFlags ?? [];
  if (!flags.length) return null;
  return (
    <Alert variant="warning">
      <AlertTriangle />
      <span>데이터 확인 사항: {flags.map((flag) => qualityText(flag)).join(" · ")}</span>
    </Alert>
  );
}

/**
 * ② 매매 리포트: the swing four-phase method in one page — ① the market environment it reads,
 * ② the targets it buys from this report, ③ what the swing mock account actually holds and did.
 */
export default function TradingPage({ now, date }: { now?: Date; date?: string }) {
  const { report, error, loading, available } = useMarketReportFor(now, date);
  const swing = useSwingAccount();
  // A dated page shows that day's long-term reading only, never a later one.
  const longTerm = useLongTermState(Boolean(report) && !loading, date && report?.displayDate === date ? date : undefined);
  const plan = report ? swingPlan(report) : null;
  const boost = swing.account ? sizeBoost(swing.account.trades) : 1;
  // Same report list as the market report's archive; each day opens /trading/<date>.
  const archive = available.map((item) => ({
    href: `/trading/${item.displayDate}`, label: koreanDate(item.displayDate), detail: `미국장 ${koreanDate(item.marketDate)}`,
    active: item.displayDate === report?.displayDate,
  }));
  return (
    <AppShell current="trading" footerNote="4국면 규칙으로 고르고 모의계좌로 확인하는 스윙 매매 · 매수·매도 추천이 아닙니다" sidebar={<MarketSidebar archive={archive} />}>
      <PageHeader scene="trail" eyebrow={report ? `${koreanDate(report.displayDate)} · 미국장 ${koreanDate(report.marketDate)} 종가 기준` : "매매 리포트"} title="매매 리포트"
        description="스윙 4국면 규칙으로 ① 지금 시장 환경을 정하고, ② 그 규칙이 고른 매매 대상과 ③ 같은 규칙으로 운용하는 모의계좌의 실제 결과를 차례로 보여 줍니다. 모의계좌는 $10,000으로 2026년 12월 7일(미국장)부터 운용하며 실제 주문은 하지 않습니다." />
      {loading && !report && <PageSkeleton label="매매 리포트를 불러오는 중입니다." blocks={["h-[28rem] md:h-52", "h-96 md:h-72", "h-96", "h-72"]} />}
      {error && <Alert variant="destructive" role="alert">{error}</Alert>}
      {report && plan && <>
        <NoNewSession report={report} reports={available} className="m-0 rounded-md border border-warn/20 bg-warn-soft px-3 py-2 text-sm text-foreground" />
        <MarketVerdicts report={report} longTerm={longTerm.value} loading={longTerm.loading} />
        <EnvironmentCard report={report} plan={plan} boost={boost} />
        <TargetsCard report={report} plan={plan} account={swing.account} />
        <Quality report={report} />
      </>}
      <section aria-labelledby="account-heading" className="sheet flex flex-col gap-8">
        <h2 id="account-heading" className="m-0 flex items-center gap-2 text-xl font-extrabold tracking-tight"><Wallet className="size-5 text-primary" />③ 모의계좌 결과</h2>
        <SwingAccountSection {...swing} report={report} initialDay={report?.tradeDate ?? null} />
      </section>
      <p className="m-0 text-xs text-muted-foreground">정해진 규칙에서 나온 매매 조건과 모의 기록이며 매수·매도 추천이 아닙니다. 실제 주문 전 가격·일정을 직접 확인하세요.</p>
      <PageNotes kind="trading" />
    </AppShell>
  );
}

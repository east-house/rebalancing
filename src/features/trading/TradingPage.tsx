import { AlertTriangle, ListOrdered, Wallet } from "lucide-react";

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
import { SwingAccountRecords, SwingAccountResult, useSwingAccount } from "../swing-account/SwingAccountSection";
import { swingPlan } from "../swing-account/swingPlan";
import MarketVerdicts from "../verdicts/MarketVerdicts";
import { useLongTermState } from "../verdicts/useLongTermState";
import EnvironmentCard from "./PhaseCard";
import TargetsCard from "./TargetsCard";
import { qualityText } from "./tradingRules";

const groupTitle = "m-0 flex items-center gap-2 text-xl font-extrabold tracking-tight";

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
 * 매매 리포트: the swing four-phase method in one page — ① how the mock account is doing, ② the market
 * environment it reads, ③ the targets it buys from this report, ④ the calculator and its long records.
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
        description="스윙 4국면 규칙으로 운용하는 ① 모의계좌의 결과를 먼저 보여 주고, ② 그 규칙이 읽은 지금 시장 환경과 ③ 고른 매매 대상, ④ 거래 기록을 이어서 보여 줍니다. 모의계좌는 $10,000으로 2026년 12월 7일(미국장)부터 운용하며 실제 주문은 하지 않습니다." />
      {error && <Alert variant="destructive" role="alert">{error}</Alert>}
      <section aria-labelledby="account-heading" className="sheet flex flex-col gap-8">
        <div className="flex flex-col gap-1">
          <h2 id="account-heading" className={groupTitle}><Wallet className="size-5 text-primary" />① 모의계좌 결과</h2>
          {date && <p className="m-0 text-sm text-muted-foreground">지난 리포트에서도 계좌는 최신 기록입니다.</p>}
        </div>
        <SwingAccountResult {...swing} />
      </section>
      {loading && !report && <PageSkeleton label="매매 리포트를 불러오는 중입니다." blocks={["h-[28rem] md:h-52", "h-96 md:h-72", "h-96", "h-72"]} />}
      {report && plan && <>
        <NoNewSession report={report} reports={available} className="m-0 rounded-md border border-warn/20 bg-warn-soft px-3 py-2 text-sm text-foreground" />
        <MarketVerdicts report={report} longTerm={longTerm.value} loading={longTerm.loading} />
        <EnvironmentCard report={report} plan={plan} boost={boost} />
        <TargetsCard report={report} plan={plan} account={swing.account} />
        <Quality report={report} />
      </>}
      {swing.account && (
        <section aria-labelledby="records-heading" className="sheet flex flex-col gap-8">
          <h2 id="records-heading" className={groupTitle}><ListOrdered className="size-5 text-primary" />④ 따라 하기와 거래 기록</h2>
          <SwingAccountRecords account={swing.account} report={report} initialDay={report?.tradeDate ?? null} />
        </section>
      )}
      <p className="m-0 text-xs text-muted-foreground">정해진 규칙에서 나온 매매 조건과 모의 기록이며 매수·매도 추천이 아닙니다. 실제 주문 전 가격·일정을 직접 확인하세요.</p>
      <PageNotes kind="trading" />
    </AppShell>
  );
}

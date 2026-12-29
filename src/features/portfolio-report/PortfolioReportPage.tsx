import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { loadC1Account, type SharedC1Account } from "../../api/portfolioReport";
import { useReportRefresh } from "../../api/useReportRefresh";
import AppShell, { PageHeader } from "../../components/AppShell";
import PageNotes from "../../components/PageNotes";
import { Button } from "../../components/ui/button";
import RecentRows from "../../components/RecentRows";
import { Card, CardDescription, CardHeader, CardTitle } from "../../components/ui/card";
import { Alert } from "../../components/ui/feedback";
import { PageSkeleton } from "../../components/ui/skeleton";
import { useMarketReportFor } from "../market-report/useLatestMarketReport";
import MarketVerdicts from "../verdicts/MarketVerdicts";
import type { LongTermState } from "../verdicts/useLongTermState";
import { useI1Reports } from "./useI1Reports";
import { i1Signal } from "./i1Signal";
import PortfolioEnvironmentCard from "./PortfolioEnvironmentCard";
import PortfolioTargetsCard from "./PortfolioTargetsCard";
import SectionSidebar, { type SidebarItem } from "../../components/SectionSidebar";
import { koreanDate } from "../market-report/reportFormat";
import { Table, TBody, THead, Td, Th, Tr } from "../../components/ui/table";
import { cn } from "../../lib/utils";
import DividendCard from "./DividendCard";
import PortfolioPublicationStatus from "./PortfolioPublicationStatus";
import { DIVIDEND_TAX_RATE, LEGACY_KEY, accountKey, cashReserveOf, dividendsAsOf, isCashEtf, isCore, type AccountDay } from "./portfolioReportModel";
import { DEFAULT_CASH, H2B_MAX_STOCKS, STRATEGIES, holdsBil, type StrategyId } from "./portfolioStrategies";

interface Props {
  onOpenReport?: () => void; onOpenPortfolioReport?: () => void; onOpenVr?: () => void;
  /** Korean report date of the account day to show, from /portfolio-report/<date>; the latest day when absent. */
  date?: string;
}
/** The one long-term method this report runs. */
const STRATEGY: StrategyId = "c1";
const money = (value: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);
const pct = (value: number) => `${value >= 0 ? "+" : ""}${(value * 100).toFixed(2)}%`;
const share = (value: number) => `${(value * 100).toFixed(1)}%`;
const signed = (value: number) => `${value > 0 ? "+" : ""}${money(value)}`;
/** When the server last advanced the account: an observed UTC instant shown in Korean time, the same way as the publication status. */
const updatedText = (value: string) => new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "short", timeStyle: "short" }).format(new Date(value));
/** "현금 비중 30.0% 설정 (기본 40.0%)" or "현금 비중 40.0% (기본 설계)"; C1 holds that share in BIL. */
export function reserveLabel(strategy: StrategyId, value: number) {
  const base = DEFAULT_CASH[strategy], what = holdsBil(strategy) ? "현금 몫(BIL 보유)" : "현금 비중";
  return Math.abs(value - base) < 1e-9 ? `${what} ${share(value)} (기본 설계)` : `${what} ${share(value)} 설정 (기본 ${share(base)})`;
}
function download(value: unknown, name: string) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }));
  const link = document.createElement("a"); link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Cash, BIL (C1 cash ETF), S&P 500 core ETF (SPYM, or IVV held by older accounts) and individual-stock shares of equity. */
export function allocation(day: AccountDay) {
  const ivv = day.holdings.filter(item => isCore(item.ticker)).reduce((sum, item) => sum + item.value, 0);
  const bil = day.holdings.filter(item => isCashEtf(item.ticker)).reduce((sum, item) => sum + item.value, 0);
  const stocks = day.holdings.filter(item => !isCore(item.ticker) && !isCashEtf(item.ticker));
  const stockValue = stocks.reduce((sum, item) => sum + item.value, 0);
  const equity = day.equity || 1;
  return { cash: day.cash / equity, ivv: ivv / equity, bil: bil / equity, stocks: stockValue / equity, stockCount: stocks.length,
    cashValue: day.cash, ivvValue: ivv, bilValue: bil, stockValue };
}
function targetMix(day: AccountDay) {
  const names = day.pending?.names ?? (day.targetNames ?? []).map(ticker => ({ ticker, weight: day.targetWeights?.[ticker] }));
  if (!names.length) return null;
  const weight = (item: { ticker: string; weight?: number }) => item.weight ?? 1 / names.length;
  const ivv = names.filter(item => isCore(item.ticker)).reduce((sum, item) => sum + weight(item), 0);
  const bil = names.filter(item => isCashEtf(item.ticker)).reduce((sum, item) => sum + weight(item), 0);
  const stocks = names.filter(item => !isCore(item.ticker) && !isCashEtf(item.ticker)).reduce((sum, item) => sum + weight(item), 0);
  return { ivv, bil, stocks, cash: Math.max(0, 1 - ivv - bil - stocks), names: names.map(item => ({ ticker: item.ticker, weight: weight(item) })) };
}


const MIX_COLORS = { stocks: "bg-primary", ivv: "bg-[#4f6d8f]", bil: "bg-[#c08a1e]", cash: "bg-[#d5dbe1]" } as const;
const tone = (value: number) => value > 0 ? "text-up" : value < 0 ? "text-down" : "";

function EquityChart({ days, capital }: { days: AccountDay[]; capital: number }) {
  const values = [capital, ...days.map(day => day.equity)];
  const min = Math.min(...values), max = Math.max(...values), span = Math.max(max - min, capital * 0.01);
  const y = (value: number) => 150 - (value - min) / span * 125;
  const points = days.map((day, i) => `${20 + i / Math.max(1, days.length - 1) * 760},${y(day.equity)}`).join(" ");
  return <figure className="m-0 flex flex-col gap-2"><figcaption className="flex flex-wrap items-baseline justify-between gap-2 text-md font-bold">총자산 추이 <span className="text-xs font-normal text-muted-foreground">점선: 초기 투자금 {money(capital)}</span></figcaption>
    <svg viewBox="0 0 800 180" role="img" aria-label="보고일별 총자산 추이" className="h-auto w-full"><line x1="20" x2="780" y1={y(capital)} y2={y(capital)} stroke="#94a3b8" strokeDasharray="5 5" /><polyline points={points} fill="none" stroke="var(--tm-primary)" strokeWidth="3" />
      {days.length === 1 && <circle cx="20" cy={y(days[0].equity)} r="4" fill="var(--tm-primary)" />}</svg>
    <div className="flex items-center justify-between text-xs text-muted-foreground"><span>{days[0]?.reportDate}</span><strong className="text-base text-foreground">{money(days.at(-1)?.equity ?? capital)}</strong><span>{days.at(-1)?.reportDate}</span></div>
  </figure>;
}

function AllocationCard({ day, strategy, reserve }: { day: AccountDay; strategy: StrategyId; reserve: number }) {
  const mix = allocation(day), target = targetMix(day);
  const legend = [
    { key: "stocks", label: `개별 주식 ${mix.stockCount}종목`, share: mix.stocks, value: mix.stockValue, show: true },
    { key: "ivv", label: "S&P 500 ETF (SPYM)", share: mix.ivv, value: mix.ivvValue, show: true },
    { key: "bil", label: "단기국채 ETF (BIL)", share: mix.bil, value: mix.bilValue, show: holdsBil(strategy) || mix.bil > 0 },
    { key: "cash", label: "현금", share: mix.cash, value: mix.cashValue, show: true },
  ] as const;
  return <Card aria-label="자산 구성" className="flex flex-col gap-3">
    <CardTitle>자산 구성 · 현금{holdsBil(strategy) ? "·단기국채" : ""}과 S&amp;P 500 ETF</CardTitle>
    <CardDescription>계좌는 IVV(1주 약 $770) 대신 같은 S&amp;P 500 지수를 따르는 SPYM(1주 약 $90)으로 코어 20%를 보유합니다. 순위·비중 계산은 보고서의 IVV 자료를 그대로 씁니다.</CardDescription>
    {strategy === "h2b" && <CardDescription>H2b는 월말 신호 묶음과 월중 신호 묶음의 C1 목표를 50%씩 합칩니다. 개별 종목은 합산 비중이 큰 {H2B_MAX_STOCKS}개까지 보유하고, 남는 몫은 단기국채 ETF(BIL)로 둡니다.</CardDescription>}
    {holdsBil(strategy) && <CardDescription>{strategy === "h2b" ? "H2b(C1과 같이)는" : "C1은"} I2가 현금으로 두는 몫을 1~3개월 미국 국채 ETF(BIL)로 보유합니다. BIL도 매일 가격이 움직이며 배당 지급일에 가격이 내려가고 배당으로 보전됩니다.</CardDescription>}
    <div className="flex h-3 overflow-hidden rounded-full bg-muted" role="img" aria-label={`개별 주식 ${share(mix.stocks)}, S&P 500 ETF ${share(mix.ivv)}, 단기국채 BIL ${share(mix.bil)}, 현금 ${share(mix.cash)}`}>
      {legend.map(item => <span key={item.key} className={MIX_COLORS[item.key]} style={{ width: `${item.share * 100}%` }} />)}
    </div>
    <div className="facts grid-cols-2 lg:grid-cols-4">
      {legend.filter(item => item.show).map(item => <div key={item.key} className="fact">
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground"><i className={cn("size-2.5 shrink-0 rounded-full", MIX_COLORS[item.key])} />{item.label}</span>
        <strong className="text-lg tabular-nums">{share(item.share)}</strong><small className="text-xs text-muted-foreground tabular-nums">{money(item.value)}</small></div>)}
    </div>
    {target && <p className="m-0 text-sm text-subtle-foreground">{day.pending ? "대기 주문의 목표" : "현재 목표"} 비중: 개별 주식 {share(target.stocks)} · S&amp;P 500 ETF {share(target.ivv)}{target.bil > 0 ? ` · 단기국채 BIL ${share(target.bil)}` : ""} · 계획 현금 {share(target.cash)} ({reserveLabel(strategy, reserve)})
      <small className="block text-xs text-muted-foreground">{target.names.map(item => `${item.ticker} ${share(item.weight)}`).join(" · ")}. 정수 주식만 사므로 실제 현금은 계획보다 조금 많을 수 있습니다.</small></p>}
  </Card>;
}

/** Browser-made accounts (old methods, and C1 accounts calculated in this browser before the shared account), kept for download. */
function archivedRecords(): { name: string; value: string }[] {
  const keys = [...STRATEGIES.map(item => ({ key: accountKey(item.id), name: `${item.id}-${item.id === STRATEGY ? "browser-" : ""}account-backup.json` })),
    { key: `${accountKey(STRATEGY)}.previous`, name: "c1-browser-previous-backup.json" },
    { key: LEGACY_KEY, name: "previous-portfolio-backup.json" }];
  return keys.flatMap(({ key, name }) => {
    try { const value = localStorage.getItem(key); return value ? [{ name, value }] : []; }
    catch { return []; }
  });
}

/** The market report is read only once this page's own parts are shown. */
function PortfolioVerdicts({ longTerm, date }: { longTerm: LongTermState | null; date?: string }) {
  const { report, loading } = useMarketReportFor(undefined, date);
  // The hook falls back to the latest report; a dated page shows that day's reading or none.
  return <MarketVerdicts report={date && report?.displayDate !== date ? null : report} longTerm={longTerm} loading={loading} />;
}

export default function PortfolioReportPage({ date, ...props }: Props) {
  const refresh = useReportRefresh();
  const strategy = STRATEGY;
  const [account, setAccount] = useState<SharedC1Account | null>(null);
  const [loading, setLoading] = useState(true), [error, setError] = useState("");
  const [archived] = useState(archivedRecords);
  const viewDate = date && account?.days.some(item => item.reportDate === date) ? date : "";
  // A dated page reads the I1 report of that day, so ② and ③ show what the account saw then.
  const i1 = useI1Reports(viewDate || undefined);
  const info = STRATEGIES.find(item => item.id === STRATEGY)!;

  // The account is advanced on the server at each publication; the page only reads it.
  useEffect(() => {
    let active = true;
    setLoading(true);
    loadC1Account()
      .then(next => { if (active) { setAccount(next); setError(""); } })
      .catch(reason => { if (active) setError(reason instanceof Error ? reason.message : "C1 계좌를 불러오지 못했습니다."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [refresh]);

  const day = account?.days.find(item => item.reportDate === viewDate) ?? account?.days.at(-1);
  const dividends = account && day ? dividendsAsOf(account, day.reportDate) : [];
  // Tax still to be taken by the next report, for dividends credited before tax was applied.
  const untaxed = dividends.reduce((sum, item) => sum + (item.tax === undefined ? item.cash * DIVIDEND_TAX_RATE : 0), 0);
  const visibleDays = account?.days.filter(item => item.reportDate <= (day?.reportDate ?? "")) ?? [];
  const visibleTrades = account?.trades.filter(item => item.executionDate <= (day?.marketDate ?? "")) ?? [];

  const metric = "fact";
  const signal = i1.current ? i1Signal(i1.current, i1.previous) : null;
  const ready = !loading && Boolean(i1.current || i1.error);
  const longTerm = signal ? { state: signal.marketState, ivvVs200: signal.ivvVs200, marketDate: signal.signalDate } : null;
  const cashReserve = account ? cashReserveOf(account) : DEFAULT_CASH[STRATEGY];
  // Like the trading report: every account day is a dated page in the sidebar.
  const records: SidebarItem[] = [...(account?.days ?? [])].reverse().map(item => ({
    href: `/portfolio-report/${item.reportDate}`, label: koreanDate(item.reportDate),
    detail: `총자산 ${money(item.equity)} · ${pct(item.returnRate)}`, active: item.reportDate === day?.reportDate && Boolean(viewDate),
  }));
  const sidebar = <SectionSidebar label="포트폴리오 리포트" groups={[{ items: [{ href: "/portfolio-report", label: "최신 계좌", active: !viewDate }] }, { title: "일별 자산 기록", items: records }]} />;
  return <AppShell current="portfolio" {...props} sidebar={sidebar} footerNote="정수 주식으로 추적하는 C1 가상계좌">
      <PageHeader scene="terraces" eyebrow={`장기 매매 · ${info.title}`} title="포트폴리오 리포트"
        description="장기 매매법 C1 하나로 운용합니다. ① 가상계좌가 실제로 어떻게 됐는지를 먼저 보고, ② 지금 읽는 환경, ③ 규칙이 정한 매매 대상, ④ 배당과 거래 내역을 이어서 봅니다. 실제 증권사 주문은 하지 않습니다."
        actions={account && <Button variant="outline" onClick={() => download(account, "c1-account-backup.json")}><Download /> 계좌 기록 다운로드</Button>} />
      {!ready && <PageSkeleton label="C1 계좌를 불러오고 있습니다." blocks={["h-[28rem] md:h-52", "h-96 md:h-72", "h-96", "h-72"]} />}
      {ready && <>
      {account?.shared.halted && <Alert role="status">계좌는 {account.days.at(-1)?.reportDate} 보고서까지 반영돼 있습니다. {account.shared.halted.reportDate} 보고서는 아직 계산에 필요한 자료가 없어 자료가 게시되면 이어서 반영합니다. ({account.shared.halted.reason})</Alert>}
      {error && <Alert role="alert" variant="destructive">{error}</Alert>}
      {date && account && !viewDate && <Alert role="status">이 계좌에는 {date} 보고일 기록이 없어 최신 계좌를 보여줍니다.</Alert>}
      <section aria-labelledby="portfolio-account-heading" className="sheet flex flex-col gap-8">
        <h2 id="portfolio-account-heading" className="m-0 text-xl font-extrabold tracking-tight">① 모의계좌 결과</h2>
        {!account && !loading && <Alert role="status">C1 계좌를 준비하고 있습니다. 다음 포트폴리오 보고서 게시 때 계산되어 이곳에 표시됩니다.</Alert>}
          {account && day && <>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-0.5"><strong className="text-base">공용 C1 계좌 · 시작 {account.startDate} · 초기 투자금 {money(account.initialCapital)} · {reserveLabel(strategy, cashReserveOf(account))}</strong>
              <span className="text-sm text-muted-foreground">{day.reportDate} 보고서 · 미국 {day.marketDate} 종가 기준{viewDate ? " · 해당 날짜에 저장된 보유 내역과 손익" : ` · 한국시간 ${updatedText(account.shared.updatedAt)} 계산`}</span></div>
            </div>
          <section className="facts grid-cols-2 lg:grid-cols-4" aria-label="계좌 손익 요약">
            <div className={cn(metric, "col-span-2")}><span className="text-xs text-muted-foreground">현재 총자산</span><strong className="text-2xl font-extrabold tracking-tight tabular-nums">{money(day.equity)}</strong><small className="text-xs text-muted-foreground">주식·ETF 평가액 + 현금</small></div>
            <div className={metric}><span className="text-xs text-muted-foreground">총손익 / 수익률</span><strong className={cn("text-lg tabular-nums", tone(day.totalPnl))}>{signed(day.totalPnl)}</strong><small className="text-xs text-muted-foreground">{pct(day.returnRate)} · 초기 투자금 대비</small></div>
            <div className={metric}><span className="text-xs text-muted-foreground">보유 현금 / 비중</span><strong className="text-lg tabular-nums">{money(day.cash)}</strong><small className="text-xs text-muted-foreground">총자산의 {share(allocation(day).cash)} · 정수 매수 후 남은 금액 포함</small></div>
            <div className={metric}><span className="text-xs text-muted-foreground">S&amp;P 500 ETF 보유 / 비중</span><strong className="text-lg tabular-nums">{money(allocation(day).ivvValue)}</strong><small className="text-xs text-muted-foreground">총자산의 {share(allocation(day).ivv)}</small></div>
            <div className={metric}><span className="text-xs text-muted-foreground">실현손익</span><strong className="text-lg tabular-nums">{signed(day.realizedPnl)}</strong><small className="text-xs text-muted-foreground">매도로 확정된 손익</small></div>
            <div className={metric}><span className="text-xs text-muted-foreground">평가손익</span><strong className="text-lg tabular-nums">{signed(day.unrealizedPnl)}</strong><small className="text-xs text-muted-foreground">보유 종목의 미확정 손익</small></div>
            <div className={metric}><span className="text-xs text-muted-foreground">받은 배당({untaxed ? "세전" : "세후"})</span><strong className="text-lg tabular-nums">{money(day.dividendTotal ?? 0)}</strong><small className="text-xs text-muted-foreground">{untaxed ? `세금 ${money(untaxed)}는 다음 보고서에서 차감` : "세금 15%를 뺀 금액 · 총손익에 포함"}</small></div>
          </section>
          <AllocationCard day={day} strategy={strategy} reserve={cashReserveOf(account)} />
            <Card><EquityChart days={visibleDays} capital={account.initialCapital} /></Card>
          <Card><CardHeader><CardTitle>보유 종목과 수익</CardTitle><CardDescription>평균매수단가는 매수 비용을 포함합니다. 비중은 총자산(현금 포함) 대비입니다. S&amp;P 500 ETF(SPYM, IVV 대체)는 시장 코어로 따로 표시합니다.</CardDescription>
            {(day.targetNames ?? []).some(ticker => !day.holdings.some(item => item.ticker === ticker)) && <CardDescription>목표 종목 중 미보유: {(day.targetNames ?? []).filter(ticker => !day.holdings.some(item => item.ticker === ticker)).join(" · ")}. 배정금액으로 1주를 살 수 없으면 해당 금액은 현금으로 남깁니다.</CardDescription>}</CardHeader>
            {!day.holdings.length ? <p className="m-0 text-sm text-muted-foreground">아직 체결된 보유 종목이 없습니다. 주문 대기 또는 1주 매수에 필요한 금액 부족으로 현금을 보유하고 있습니다.</p> : <Table minWidth={980} stack><THead><Tr><Th>종목</Th><Th>구분</Th><Th className="text-right">비중</Th><Th>최초 매수일 / 최근 매수일</Th><Th className="text-right">수량</Th><Th className="text-right">평균매수단가</Th><Th className="text-right">기준 종가</Th><Th className="text-right">매수원가</Th><Th className="text-right">평가액</Th><Th className="text-right">평가손익</Th><Th className="text-right">수익률</Th></Tr></THead><TBody>
              {[...day.holdings].sort((a, b) => { const order = (t: string) => isCore(t) ? 0 : isCashEtf(t) ? 2 : 1; return order(a.ticker) - order(b.ticker) || b.value - a.value; }).map(item => <Tr key={item.ticker}><Td><strong className={cn(isCore(item.ticker) && "text-[#4f6d8f]", isCashEtf(item.ticker) && "text-[#9a6a12]")}>{item.ticker}</strong><small>{item.name}</small></Td><Td className="whitespace-normal">{isCore(item.ticker) ? "시장 ETF(코어)" : isCashEtf(item.ticker) ? "현금 대체(단기국채 ETF)" : "개별 주식"}</Td><Td className="text-right">{share(item.value / day.equity)}</Td><Td>{item.firstBuyDate}<small>{item.lastBuyDate}</small></Td><Td className="text-right">{item.shares}주</Td><Td className="text-right">{money(item.cost / item.shares)}</Td><Td className="text-right">{money(item.close)}</Td><Td className="text-right">{money(item.cost)}</Td><Td className="text-right">{money(item.value)}</Td><Td className={cn("text-right font-semibold", tone(item.pnl))}>{signed(item.pnl)}</Td><Td className={cn("text-right", tone(item.returnRate))}>{pct(item.returnRate)}</Td></Tr>)}
              <Tr className="bg-muted/60"><Td><strong>현금</strong></Td><Td>현금</Td><Td className="text-right">{share(day.cash / day.equity)}</Td><Td colSpan={5} className="stack-hide">—</Td><Td className="text-right">{money(day.cash)}</Td><Td colSpan={2} className="stack-hide">—</Td></Tr>
            </TBody></Table>}
          </Card>
          </>}
      </section>
      <PortfolioVerdicts longTerm={longTerm} date={viewDate || undefined} />
      <PortfolioEnvironmentCard info={info} signal={signal} signalError={i1.error} day={day ?? null} reserveText={reserveLabel(STRATEGY, cashReserve)} />
      <PortfolioTargetsCard strategy={STRATEGY} signal={signal} day={day ?? null} cashReserve={cashReserve} />
      {account && day && <section aria-labelledby="portfolio-records-heading" className="sheet flex flex-col gap-8">
        <h2 id="portfolio-records-heading" className="m-0 text-xl font-extrabold tracking-tight">④ 배당과 거래 내역</h2>
          <DividendCard credits={dividends} />
          <Card><CardHeader><CardTitle>매수·매도 내역</CardTitle><CardDescription>매매는 가상 체결이며, 편도 거래비용 0.10%를 반영합니다. 날짜는 미국 체결 거래일입니다.</CardDescription></CardHeader>
            {!visibleTrades.length ? <p className="m-0 text-sm text-muted-foreground">체결 내역이 없습니다.</p> : <RecentRows items={visibleTrades} noun="체결">{(rows) => <Table minWidth={920} stack><THead><Tr><Th>체결일</Th><Th>종목</Th><Th>매매</Th><Th className="text-right">수량</Th><Th className="text-right">체결가</Th><Th className="text-right">거래금액</Th><Th className="text-right">거래비용</Th><Th className="text-right">실현손익</Th><Th>변경 사유 / 판단 기준일</Th></Tr></THead><TBody>{rows.map(item => <Tr key={item.id}><Td>{item.executionDate}</Td><Td className="font-semibold">{item.ticker}</Td><Td className={item.side === "BUY" ? "text-buy" : "text-sell"}>{item.side === "BUY" ? "매수" : "매도"}</Td><Td className="text-right">{item.shares}주</Td><Td className="text-right">{money(item.price)}</Td><Td className="text-right">{money(item.shares * item.price)}</Td><Td className="text-right">{money(item.fee)}</Td><Td className={cn("text-right", item.side === "SELL" && tone(item.realizedPnl))}>{item.side === "SELL" ? signed(item.realizedPnl) : "—"}</Td><Td className="min-w-56 whitespace-normal">{item.reason}<small>미국 {item.signalDate} 종가</small></Td></Tr>)}</TBody></Table>}</RecentRows>}
          </Card>
      </section>}
      {archived.length > 0 && <p className="m-0 text-xs text-muted-foreground">이 브라우저에 예전 매매법(I1·I2·H2b) 계좌 기록이 남아 있습니다. 이 화면은 더 이상 갱신하지 않으며, 필요하면 내려받아 보관하세요. {archived.map(item => <Button key={item.name} variant="link" onClick={() => download(JSON.parse(item.value), item.name)}>{item.name}</Button>)}</p>}
      </>}
      <PortfolioPublicationStatus reportDate={day?.reportDate} generatedAt={day?.sourceRevision} />
      <p className="m-0 text-xs text-muted-foreground">모든 방문자가 같은 계좌를 봅니다. 새 보고서는 날짜순으로 이어서 처리하며, 이미 기록한 체결은 새로고침으로 중복 실행하거나 과거 가격 개정으로 다시 쓰지 않습니다. 과거 보고서에 기반한 재구성 결과입니다.</p>
      <PageNotes kind="portfolio" />
  </AppShell>;
}

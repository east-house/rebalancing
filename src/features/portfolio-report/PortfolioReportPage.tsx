import { useEffect, useState } from "react";
import { Download, RefreshCw } from "lucide-react";
import { loadPortfolioCashQuote, loadPortfolioCoreQuote, loadPortfolioReport, loadPortfolioReportIndex, loadPortfolioStrategyInputs, type PortfolioReportIndex, type PortfolioReportPayload, type PortfolioStrategyInputs } from "../../api/portfolioReport";
import { useReportRefresh } from "../../api/useReportRefresh";
import AppShell, { PageHeader } from "../../components/AppShell";
import PageNotes from "../../components/PageNotes";
import { Button } from "../../components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle, disclosureClass as DISCLOSURE } from "../../components/ui/card";
import { Alert, Progress } from "../../components/ui/feedback";
import { Field, Input, NativeSelect } from "../../components/ui/form";
import { Segmented } from "../../components/ui/segmented";
import PortfolioTabs from "../my-portfolio/PortfolioTabs";
import I1SignalCard, { useI1Reports } from "./I1SignalCard";
import { Table, TBody, THead, Td, Th, Tr } from "../../components/ui/table";
import { cn } from "../../lib/utils";
import PortfolioDecisionReport from "./PortfolioDecisionReport";
import PortfolioPublicationStatus from "./PortfolioPublicationStatus";
import { CASH_ETF, CORE_ETF, LEGACY_KEY, accountKey, advanceAccount, cashReserveOf, createAccount, isCashEtf, isCore, strategyOf, withCashQuote, withCoreQuote, type PortfolioAccount, type AccountDay } from "./portfolioReportModel";
import { DEFAULT_CASH, H2B_MAX_STOCKS, H2B_MID_DAY, MissingStrategyInputs, STRATEGIES, h2bMidReached, holdsBil, type StrategyId } from "./portfolioStrategies";

interface Props {
  onOpenReport?: () => void; onOpenPortfolioReport?: () => void; onOpenVr?: () => void;
}
const SELECTED_KEY = "stock_strategy.us_portfolio.selected_strategy";
const money = (value: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);
const pct = (value: number) => `${value >= 0 ? "+" : ""}${(value * 100).toFixed(2)}%`;
const share = (value: number) => `${(value * 100).toFixed(1)}%`;
const signed = (value: number) => `${value > 0 ? "+" : ""}${money(value)}`;
const ids = STRATEGIES.map(item => item.id);
const RESERVE_OPTIONS = [0, 0.1, 0.2, 0.3, 0.4, 0.5];
/** "현금 비중 30.0% 설정 (기본 40.0%)" or "현금 비중 40.0% (기본 설계)"; C1 holds that share in BIL. */
export function reserveLabel(strategy: StrategyId, value: number) {
  const base = DEFAULT_CASH[strategy], what = holdsBil(strategy) ? "현금 몫(BIL 보유)" : "현금 비중";
  return Math.abs(value - base) < 1e-9 ? `${what} ${share(value)} (기본 설계)` : `${what} ${share(value)} 설정 (기본 ${share(base)})`;
}
function savedAccount(strategy: StrategyId): PortfolioAccount | null {
  try {
    const value = JSON.parse(localStorage.getItem(accountKey(strategy)) ?? "null") as PortfolioAccount | null;
    return value?.version === 3 && Array.isArray(value.days) && Array.isArray(value.trades) && strategyOf(value) === strategy
      && value.holdings.every(item => Number.isInteger(item.shares) && item.shares > 0) ? value : null;
  } catch { return null; }
}
function savedSelection(): StrategyId {
  try { const value = localStorage.getItem(SELECTED_KEY) as StrategyId | null; return value && ids.includes(value) ? value : "i1"; }
  catch { return "i1"; }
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

/** Shares published report files between accounts updated together, so each file is downloaded once. */
export interface ReportLoadCache {
  reports: Map<string, Promise<PortfolioReportPayload>>;
  core: Map<string, Promise<Awaited<ReturnType<typeof loadPortfolioCoreQuote>>>>;
  cash: Map<string, Promise<Awaited<ReturnType<typeof loadPortfolioCashQuote>>>>;
  inputs: Map<string, Promise<PortfolioStrategyInputs>>;
}
export const createLoadCache = (): ReportLoadCache => ({ reports: new Map(), core: new Map(), cash: new Map(), inputs: new Map() });
/** Each caller receives its own copy so one account's calculation can never change another's input. */
function cached<T>(map: Map<string, Promise<T>> | undefined, key: string, load: () => Promise<T>): Promise<T> {
  if (!map) return load();
  let pending = map.get(key);
  if (!pending) { pending = load(); map.set(key, pending); }
  return pending.then(value => structuredClone(value));
}

async function loadInputs(days: string[], releaseId: string | undefined, into: Record<string, PortfolioStrategyInputs>, cache?: ReportLoadCache) {
  for (let i = 0; i < days.length; i += 4) {
    await Promise.all(days.slice(i, i + 4).filter(day => !into[day]).map(async day => {
      try { into[day] = await cached(cache?.inputs, day, () => loadPortfolioStrategyInputs(day, releaseId)); } catch { /* resolved lazily below */ }
    }));
  }
}

export async function updateAccount(account: PortfolioAccount, index: PortfolioReportIndex, cache?: ReportLoadCache): Promise<PortfolioAccount> {
  const dates = index.reports.map(item => item.reportDate).filter(day => day >= account.startDate && day > (account.days.at(-1)?.reportDate ?? "")).sort();
  if (new Set(dates).size !== dates.length) throw new Error("보고서 목록에 중복 날짜가 있습니다.");
  const reports: PortfolioReportPayload[] = [];
  for (let i = 0; i < dates.length; i += 4) {
    reports.push(...await Promise.all(dates.slice(i, i + 4).map(async day => {
      const report = await cached(cache?.reports, day, () => loadPortfolioReport(day, index.releaseId));
      if (report.report_date_kst !== day || (index.releaseId && report.releaseId !== index.releaseId)) throw new Error("보고서 날짜 또는 게시 버전이 일치하지 않습니다.");
      let withCore;
      try { withCore = withCoreQuote(report, await cached(cache?.core, day, () => loadPortfolioCoreQuote(day, index.releaseId))); }
      catch (reason) {
        if (reason instanceof Error && reason.message.includes("미국장 기준일")) throw reason;
        throw new Error(`${day}: S&P 500 ETF(${CORE_ETF}) 종가 자료가 아직 게시되지 않았습니다. 'Backfill portfolio strategy inputs' 워크플로를 실행하면 생성됩니다.`);
      }
      if (!holdsBil(strategyOf(account))) return withCore;
      try { return withCashQuote(withCore, await cached(cache?.cash, day, () => loadPortfolioCashQuote(day, index.releaseId))); }
      catch (reason) {
        if (reason instanceof Error && reason.message.includes("미국장 기준일")) throw reason;
        throw new Error(`${day}: 단기국채 ETF(${CASH_ETF}) 종가 자료가 아직 게시되지 않았습니다. 'Backfill portfolio strategy inputs' 워크플로를 실행하면 생성됩니다.`);
      }
    })));
  }
  if (strategyOf(account) === "i1") return advanceAccount(account, reports);
  // I2/C1 decide only on the start day and monthly review days; preload the first reports of each month.
  // H2b also reviews its mid-month tranche on the report whose US session is the last one on or before the 15th.
  const inputs: Record<string, PortfolioStrategyInputs> = {};
  const mid = (i: number) => h2bMidReached(reports[i].signal_market_date, reports[i].proposed_execution_date);
  const usMonth = (i: number) => reports[i].signal_market_date.slice(0, 7);
  const firstMid = (i: number) => strategyOf(account) === "h2b" && mid(i) && (i === 0 || !mid(i - 1) || usMonth(i) !== usMonth(i - 1));
  await loadInputs(dates.filter((day, i) => i === 0 || day.slice(0, 7) !== dates[i - 1].slice(0, 7) || (i > 1 && day.slice(0, 7) !== dates[i - 2].slice(0, 7))
    || firstMid(i) || (i > 0 && firstMid(i - 1))), index.releaseId, inputs, cache);
  for (let attempt = 0; attempt < 24; attempt++) {
    try { return advanceAccount(account, reports, inputs); }
    catch (error) {
      if (!(error instanceof MissingStrategyInputs) || inputs[error.day]) throw error;
      try { inputs[error.day] = await cached(cache?.inputs, error.day, () => loadPortfolioStrategyInputs(error.day, index.releaseId)); }
      catch { throw new Error(`${error.day}: I2·C1 계산 자료가 아직 게시되지 않았습니다. 이전 날짜는 'Backfill portfolio strategy inputs' 워크플로를 실행하면 생성됩니다.`); }
    }
  }
  throw new Error("I2·C1 계산 자료를 불러오지 못했습니다.");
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
    <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
      {legend.filter(item => item.show).map(item => <div key={item.key} className="flex min-w-0 flex-col gap-0.5 rounded-md bg-muted px-3 py-2">
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground"><i className={cn("size-2.5 shrink-0 rounded-full", MIX_COLORS[item.key])} />{item.label}</span>
        <strong className="text-md tabular-nums">{share(item.share)}</strong><small className="text-xs text-muted-foreground tabular-nums">{money(item.value)}</small></div>)}
    </div>
    {target && <p className="m-0 text-sm text-subtle-foreground">{day.pending ? "대기 주문의 목표" : "현재 목표"} 비중: 개별 주식 {share(target.stocks)} · S&amp;P 500 ETF {share(target.ivv)}{target.bil > 0 ? ` · 단기국채 BIL ${share(target.bil)}` : ""} · 계획 현금 {share(target.cash)} ({reserveLabel(strategy, reserve)})
      <small className="block text-xs text-muted-foreground">{target.names.map(item => `${item.ticker} ${share(item.weight)}`).join(" · ")}. 정수 주식만 사므로 실제 현금은 계획보다 조금 많을 수 있습니다.</small></p>}
  </Card>;
}

function Comparison({ accounts, current, onSelect }: { accounts: Record<StrategyId, PortfolioAccount | null>; current: StrategyId; onSelect: (id: StrategyId) => void }) {
  const rows = STRATEGIES.map(info => ({ info, account: accounts[info.id], day: accounts[info.id]?.days.at(-1) }));
  if (rows.filter(row => row.day).length < 2) return null;
  return <Card><CardHeader><CardTitle>매매법 비교</CardTitle><CardDescription>시작일·투자금·현금 비중이 다르면 수익률을 직접 비교할 수 없습니다. 같은 조건으로 시작하면 같은 조건의 비교가 됩니다.</CardDescription></CardHeader>
    <Table minWidth={860} stack><THead><Tr><Th>매매법</Th><Th>시작일 / 투자금</Th><Th>최신 보고일</Th><Th className="text-right">총자산</Th><Th className="text-right">수익률</Th><Th className="text-right">현금</Th><Th className="text-right">단기국채 BIL</Th><Th className="text-right">S&amp;P 500 ETF</Th><Th>개별 주식</Th></Tr></THead>
      <TBody>{rows.map(({ info, account, day }) => { const mix = day ? allocation(day) : null; return <Tr key={info.id} className={cn(info.id === current && "bg-primary-soft/60")}>
        <Td><Button variant="link" className="font-bold" onClick={() => onSelect(info.id)}>{info.label}</Button></Td>
        {account && day && mix ? <><Td>{account.startDate}<small>{money(account.initialCapital)} · {reserveLabel(info.id, cashReserveOf(account))}</small></Td><Td>{day.reportDate}</Td><Td className="text-right">{money(day.equity)}</Td><Td className={cn("text-right font-semibold", tone(day.returnRate))}>{pct(day.returnRate)}</Td><Td className="text-right">{share(mix.cash)}</Td><Td className="text-right">{share(mix.bil)}</Td><Td className="text-right">{share(mix.ivv)}</Td><Td>{share(mix.stocks)} · {mix.stockCount}종목</Td></> : <Td colSpan={8} className="text-muted-foreground">계좌 미시작</Td>}
      </Tr>; })}</TBody></Table></Card>;
}

export default function PortfolioReportPage(props: Props) {
  const refresh = useReportRefresh();
  const [strategy, setStrategy] = useState<StrategyId>(savedSelection);
  const [accounts, setAccounts] = useState<Record<StrategyId, PortfolioAccount | null>>(() => ({ i1: savedAccount("i1"), i2: savedAccount("i2"), c1: savedAccount("c1"), h2b: savedAccount("h2b") }));
  const [index, setIndex] = useState<PortfolioReportIndex | null>(null);
  const [capital, setCapital] = useState(2819);
  const [start, setStart] = useState("2026-08-17");
  const [reserve, setReserve] = useState(() => DEFAULT_CASH[savedSelection()]);
  const [viewDate, setViewDate] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [uniformReserve, setUniformReserve] = useState(false), [progress, setProgress] = useState(""), [progressCount, setProgressCount] = useState<[number, number] | null>(null);
  const [legacy] = useState(() => localStorage.getItem(LEGACY_KEY));
  const i1 = useI1Reports();
  const account = accounts[strategy];
  const info = STRATEGIES.find(item => item.id === strategy)!;

  const persist = (next: PortfolioAccount) => {
    const id = strategyOf(next);
    try { localStorage.setItem(accountKey(id), JSON.stringify(next)); }
    catch { throw new Error("계좌 기록을 저장하지 못했습니다. 기존 계좌는 유지됩니다."); }
    setAccounts(previous => ({ ...previous, [id]: next }));
  };
  const select = (id: StrategyId) => {
    setStrategy(id); setViewDate(""); setError(""); setReserve(DEFAULT_CASH[id]);
    try { localStorage.setItem(SELECTED_KEY, id); } catch { /* selection is a convenience only */ }
  };
  useEffect(() => {
    let active = true;
    setBusy(true);
    (async () => {
      const problems: string[] = [];
      try {
        const list = await loadPortfolioReportIndex();
        if (!active) return;
        setIndex(list);
        if (!list.reports.some(item => item.reportDate === start)) setStart([...list.reports].sort((a, b) => a.reportDate.localeCompare(b.reportDate))[0]?.reportDate ?? "");
        const cache = createLoadCache();
        for (const id of ids) {
          const saved = savedAccount(id);
          if (!saved) continue;
          try { const next = await updateAccount(saved, list, cache); if (active) persist(next); }
          catch (reason) { problems.push(`${STRATEGIES.find(item => item.id === id)!.label}: ${reason instanceof Error ? reason.message : "갱신 실패"}`); }
        }
        if (active) setError(problems.join(" / "));
      } catch (reason) { if (active) setError(reason instanceof Error ? reason.message : "보고서 조회 실패"); }
      finally { if (active) setBusy(false); }
    })();
    return () => { active = false; };
  }, [refresh]);

  const begin = async () => {
    if (!index || busy) return;
    setBusy(true); setError("");
    try {
      const next = await updateAccount(createAccount(start, capital, strategy, reserve), index);
      if (!next.days.length) throw new Error("선택한 시작일의 보고서가 없습니다.");
      persist(next); setViewDate("");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "계좌 생성 실패"); }
    finally { setBusy(false); }
  };
  const short = (id: StrategyId) => STRATEGIES.find(item => item.id === id)!.label.split(" ")[0];
  const missing = ids.filter(id => !accounts[id]);
  const firstVisit = missing.length === ids.length;
  /** Starts every strategy that has no saved account with one start date and capital; saved accounts are left untouched. */
  const beginAll = async () => {
    if (!index || busy) return;
    const targets = ids.filter(id => !accounts[id] && !savedAccount(id));
    if (!targets.length) return;
    setBusy(true); setError(""); setNotice("");
    const cache = createLoadCache(), started = new Set<StrategyId>(), problems: Partial<Record<StrategyId, string>> = {};
    let done = 0;
    setProgress(`${targets.map(short).join("·")} 계좌를 함께 계산하고 있습니다 (완료 0/${targets.length})`); setProgressCount([0, targets.length]);
    await Promise.all(targets.map(async id => {
      try {
        const next = await updateAccount(createAccount(start, capital, id, uniformReserve ? reserve : DEFAULT_CASH[id]), index, cache);
        if (!next.days.length) throw new Error("선택한 시작일의 보고서가 없습니다.");
        persist(next); started.add(id);
      } catch (reason) { problems[id] = `${short(id)}: ${reason instanceof Error ? reason.message : "계좌 생성 실패"}`; }
      finally { done += 1; setProgress(`${targets.map(short).join("·")} 계좌를 함께 계산하고 있습니다 (완료 ${done}/${targets.length})`); setProgressCount([done, targets.length]); }
    }));
    const startedLabels = targets.filter(id => started.has(id)).map(short);
    const kept = ids.filter(id => !targets.includes(id)).map(short);
    setNotice(`${startedLabels.length ? `${startedLabels.join("·")} 계좌를 ${start} · ${money(capital)}로 시작했습니다.` : "새로 시작한 계좌가 없습니다."}${kept.length ? ` 기존 계좌(${kept.join("·")})는 그대로 유지했습니다.` : ""}`);
    setError(targets.map(id => problems[id]).filter(Boolean).join(" / "));
    setViewDate(""); setProgress(""); setProgressCount(null); setBusy(false);
  };
  const startDates = [...(index?.reports ?? [])].sort((a, b) => a.reportDate.localeCompare(b.reportDate));
  const startControls = (single: boolean) => <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-[repeat(3,minmax(0,200px))_auto]">
    <Field>시작 보고일<NativeSelect aria-label="시작 보고일" value={start} onChange={event => setStart(event.target.value)}>{startDates.map(item => <option key={item.reportDate} value={item.reportDate}>{item.reportDate}</option>)}</NativeSelect></Field>
    <Field>초기 투자금(USD)<Input aria-label="초기 투자금(USD)" type="number" min="1" step="1" value={capital} onChange={event => setCapital(Number(event.target.value))} /></Field>
    <Field>현금 비중<NativeSelect aria-label="현금 비중" value={reserve} onChange={event => setReserve(Number(event.target.value))}>{RESERVE_OPTIONS.map(value => <option key={value} value={value}>{`${Math.round(value * 100)}%${Math.abs(value - DEFAULT_CASH[strategy]) < 1e-9 ? " (기본 설계)" : ""}`}</option>)}</NativeSelect></Field>
    {single && <Button disabled={busy || !index} onClick={begin}>이 금액으로 계좌 시작</Button>}</div>;
  const bulkStart = missing.length > 0 && <div className="flex flex-col gap-2 border-t pt-4">
    <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[minmax(0,420px)_auto]">
      <Field>동시 시작 현금 비중<NativeSelect aria-label="동시 시작 현금 비중" value={uniformReserve ? "uniform" : "default"} onChange={event => setUniformReserve(event.target.value === "uniform")}>
        <option value="default">매매법별 기본 설계 ({STRATEGIES.map(item => `${short(item.id)} ${Math.round(DEFAULT_CASH[item.id] * 100)}%`).join(" · ")})</option>
        <option value="uniform">위 현금 비중 {Math.round(reserve * 100)}%로 모두 통일</option></NativeSelect></Field>
      <Button variant={account ? "default" : "outline"} disabled={busy || !index} onClick={beginAll}>4가지 매매법 동시 시작</Button>
    </div>
    <p className="m-0 text-xs text-muted-foreground">이미 시작한 계좌{ids.length > missing.length ? `(${ids.filter(id => accounts[id]).map(short).join("·")})` : ""}는 그대로 두고, 미시작 계좌({missing.map(short).join("·")})만 같은 시작 보고일·초기 투자금으로 시작합니다. 시작일의 계산 자료가 없는 매매법은 건너뛰고 사유를 표시합니다.</p>
  </div>;
  const day = account?.days.find(item => item.reportDate === viewDate) ?? account?.days.at(-1);
  const visibleDays = account?.days.filter(item => item.reportDate <= (day?.reportDate ?? "")) ?? [];
  const visibleTrades = account?.trades.filter(item => item.executionDate <= (day?.marketDate ?? "")) ?? [];
  const pendingWeights = day?.pending?.names.some(item => item.weight !== undefined);

  const metric = "flex min-w-0 flex-col gap-1 rounded-lg border bg-card p-4";
  // First visit: the start steps come first and the publication schedule follows them.
  const publicationStatus = <PortfolioPublicationStatus reportDate={day?.reportDate ?? index?.reports[0]?.reportDate} generatedAt={day?.sourceRevision ?? index?.reports.find(item => item.reportDate === (day?.reportDate ?? index.reports[0]?.reportDate))?.generatedAt} />;
  return <AppShell current="portfolio" {...props} footerNote={`정수 주식으로 추적하는 ${info.label.split(" ")[0]} 가상계좌`}>
      <PortfolioTabs current="strategies" />
      <Segmented label="매매법 선택" value={strategy} onChange={select} items={STRATEGIES.map(item => ({ value: item.id, label: `${item.label}${accounts[item.id] ? "" : " · 미시작"}` }))} className="self-start" />
      <PageHeader eyebrow={`${info.title} · 정수 주식 운용`} title="내 투자금은 얼마나 변했을까?"
        description={`${info.summary} 시작일부터 매수·매도와 손익을 이어서 기록하는 가상계좌입니다. 실제 증권사 주문은 실행하지 않습니다.`}
        actions={account && <Button variant="outline" onClick={() => download(account, `${strategy}-account-backup.json`)}><Download /> 계좌 기록 다운로드</Button>} />
      {busy && <div className="flex flex-col gap-2"><p role="status" className="m-0 flex items-center gap-2 text-sm text-subtle-foreground"><RefreshCw className="size-4 animate-spin" /> {progress || "보고서를 확인하고 거래일 순서대로 계좌를 갱신하고 있습니다."}</p>
        {progressCount && <Progress value={progressCount[0]} max={progressCount[1]} label="동시 시작 진행" />}</div>}
      {notice && <Alert role="status" variant="success">{notice}</Alert>}
      {error && <Alert role="alert" variant="destructive">{error}</Alert>}
      {!firstVisit && publicationStatus}
      <Comparison accounts={accounts} current={strategy} onSelect={select} />
      {strategy === "i1" && <I1SignalCard reports={i1} />}
      {!account && <Card className="flex flex-col gap-4"><CardHeader className="mb-0"><CardTitle>{info.label.split(" ")[0]} 가상계좌 시작하기</CardTitle><CardDescription>정한 날짜부터 이 매매법을 그대로 따라 했다면 지금 얼마가 됐을지 계산합니다. 실제 주문은 하지 않고, 기록은 이 브라우저에만 저장됩니다.</CardDescription></CardHeader>
        {firstVisit && <ol aria-label="시작 순서" className="m-0 grid list-none grid-cols-1 gap-2 p-0 sm:grid-cols-3">
          {["위에서 매매법을 고릅니다", "시작 보고일과 투자금을 정합니다", "시작하면 새 보고서마다 자동으로 이어서 기록합니다"].map((text, step) => <li key={text} className="flex items-start gap-2 rounded-md bg-muted px-3 py-2 text-sm">
            <span className="grid size-5 shrink-0 place-items-center rounded-full bg-primary text-xs font-bold text-primary-foreground">{step + 1}</span>{text}</li>)}
        </ol>}
        {startControls(true)}
        <details className={DISCLOSURE}><summary>{info.label.split(" ")[0]} 시작 규칙 자세히</summary><p>시작 보고서의 {info.label.split(" ")[0]} 목표 종목·비중으로 다음 미국 거래일 종가에 가상 매수합니다. 1주 미만은 매수하지 않고 현금으로 남깁니다. {strategy === "i1" ? "현금 비중을 고르면(기본 0%) 매 리밸런싱마다 총자산의 그 비율을 현금으로 두고, 나머지에 매매법의 목표 비중을 같은 비율로 적용합니다." : `${info.label}의 현금 비중은 기존 설계의 계획 현금(기본 40%)을 대신합니다. S&P 500 ETF 20%는 그대로 두고 개별 종목 합계 한도가 (80% − 현금 비중)이 되며, 종목 간 비율은 하프 켈리 계산을 따릅니다.${holdsBil(strategy) ? ` ${info.label}은 이 현금 몫(하프 켈리 미사용분 포함)을 현금 대신 단기국채 ETF(BIL)로 보유합니다.` : ""}${strategy === "h2b" ? " 시작일에는 두 묶음을 같은 시작 보고서로 계산합니다." : ""}`}{strategy !== "i1" && " I2·C1·H2b는 해당 날짜의 계산 자료(수익률)가 게시된 보고일부터 시작할 수 있습니다."}</p></details>
        {bulkStart}
        {legacy && strategy === "i1" && <p className="m-0 text-sm text-muted-foreground">이전 방식의 기록은 별도로 보존돼 있습니다. 새 계좌의 체결 내역으로 변환하지 않습니다. <Button variant="link" onClick={() => download(JSON.parse(legacy), "previous-portfolio-backup.json")}>이전 기록 다운로드</Button></p>}</Card>}
      {firstVisit && publicationStatus}
      {account && missing.length > 0 && <Card className="flex flex-col gap-4"><CardHeader className="mb-0"><CardTitle>나머지 매매법 동시 시작</CardTitle><CardDescription>아직 시작하지 않은 매매법을 같은 시작 보고일·초기 투자금으로 한 번에 시작합니다. 같은 조건으로 시작하면 매매법 비교표에서 같은 조건의 비교가 됩니다.</CardDescription></CardHeader>
        {startControls(false)}
        {bulkStart}</Card>}
      {account && day && <>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-0.5"><strong className="text-base">시작 {account.startDate} · 초기 투자금 {money(account.initialCapital)} · {reserveLabel(strategy, cashReserveOf(account))}</strong>
            <span className="text-sm text-muted-foreground">{day.reportDate} 보고서 · 미국 {day.marketDate} 종가 기준{viewDate ? " · 해당 날짜에 저장된 보유 내역과 손익" : ""}</span></div>
          <Field className="w-full sm:w-72">계좌 조회일<NativeSelect aria-label="계좌 조회일" value={viewDate} onChange={event => setViewDate(event.target.value)}><option value="">최신 계좌</option>{[...account.days].reverse().map(item => <option key={item.reportDate} value={item.reportDate}>{item.reportDate} · 미국장 {item.marketDate}</option>)}</NativeSelect></Field></div>
        <section className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6" aria-label="계좌 손익 요약">
          <div className={cn(metric, "border-primary bg-primary text-primary-foreground")}><span className="text-xs opacity-80">현재 총자산</span><strong className="text-lg tabular-nums">{money(day.equity)}</strong><small className="text-xs opacity-80">주식·ETF 평가액 + 현금</small></div>
          <div className={metric}><span className="text-xs text-muted-foreground">총손익 / 수익률</span><strong className={cn("text-lg tabular-nums", tone(day.totalPnl))}>{signed(day.totalPnl)}</strong><small className="text-xs text-muted-foreground">{pct(day.returnRate)} · 초기 투자금 대비</small></div>
          <div className={metric}><span className="text-xs text-muted-foreground">보유 현금 / 비중</span><strong className="text-lg tabular-nums">{money(day.cash)}</strong><small className="text-xs text-muted-foreground">총자산의 {share(allocation(day).cash)} · 정수 매수 후 남은 금액 포함</small></div>
          <div className={metric}><span className="text-xs text-muted-foreground">S&amp;P 500 ETF 보유 / 비중</span><strong className="text-lg tabular-nums">{money(allocation(day).ivvValue)}</strong><small className="text-xs text-muted-foreground">총자산의 {share(allocation(day).ivv)}</small></div>
          <div className={metric}><span className="text-xs text-muted-foreground">실현손익</span><strong className="text-lg tabular-nums">{signed(day.realizedPnl)}</strong><small className="text-xs text-muted-foreground">매도로 확정된 손익</small></div>
          <div className={metric}><span className="text-xs text-muted-foreground">평가손익</span><strong className="text-lg tabular-nums">{signed(day.unrealizedPnl)}</strong><small className="text-xs text-muted-foreground">보유 종목의 미확정 손익</small></div>
        </section>
        <AllocationCard day={day} strategy={strategy} reserve={cashReserveOf(account)} />
        <details className={DISCLOSURE} aria-label="손익 계산 안내">
          <summary>총손익 = 실현손익 + 평가손익</summary>
          <p>총손익은 현재 총자산에서 초기 투자금을 뺀 금액입니다. 실현손익은 이미 매도한 주식에서 확정된 손익이고, 평가손익은 아직 보유 중인 주식의 평가액에서 매수원가를 뺀 금액입니다.</p>
          <p>예: 매도해서 번 돈이 $100이고 보유 주식의 평가손실이 $30이면 총손익은 +$70입니다. 아직 매도가 없으면 총손익과 평가손익이 같습니다.</p>
        </details>
        <PortfolioDecisionReport days={visibleDays} releaseId={index?.releaseId} strategy={strategy} cashReserve={cashReserveOf(account)} />
        <Card className="flex flex-col gap-2"><CardTitle>변경사항과 다음 주문</CardTitle>
          <p className="m-0 text-sm">{day.trades.length ? `미국 ${day.marketDate} 종가로 ${day.trades.length}건의 매매를 반영했습니다.` : "이 보고일에 새로 반영된 체결은 없습니다."}</p>
          {day.pending ? <div className="flex flex-col gap-1 rounded-md bg-warn-soft px-3 py-2 text-sm text-warn"><strong>{day.pending.reason}</strong><p className="m-0">판단에 사용한 미국장 {day.pending.signalDate} → 체결 예정 미국장 {day.pending.executionDate}</p><p className="m-0">목표 종목: {pendingWeights ? day.pending.names.map(item => `${item.ticker} ${share(item.weight ?? 0)}`).join(" · ") + ` · 계획 현금 ${share(Math.max(0, 1 - day.pending.names.reduce((sum, item) => sum + (item.weight ?? 0), 0)))}` : `${day.pending.names.map(item => item.ticker).join(" · ")} · 동일비중`}</p><p className="m-0">해당 거래일 종가가 확인되는 보고서에서 정수 수량을 계산해 자동 반영합니다.</p></div> : <p className="m-0 text-sm text-muted-foreground">현재 보유를 유지합니다. 매월 첫 보고일에 종목과 목표비중을 다시 확인합니다.{strategy === "h2b" ? ` 월중 묶음은 매월 미국장 ${H2B_MID_DAY}일 이전 마지막 거래일 종가를 기준으로 하는 보고서에서 다시 확인합니다.` : ""}</p>}
          <details className={DISCLOSURE}><summary>누적 변경 알림 ({visibleDays.filter(item => item.trades.length || item.pending?.reportDate === item.reportDate).length})</summary>{visibleDays.filter(item => item.trades.length || item.pending?.reportDate === item.reportDate).map(item => <p key={item.reportDate}>{item.reportDate} · {item.trades.length ? `${item.trades.length}건 체결` : item.pending?.reason}</p>)}</details>
        </Card>
        <Card><EquityChart days={visibleDays} capital={account.initialCapital} /></Card>
        <Card><CardHeader><CardTitle>보유 종목과 수익</CardTitle><CardDescription>평균매수단가는 매수 비용을 포함합니다. 비중은 총자산(현금 포함) 대비입니다. S&amp;P 500 ETF(SPYM, IVV 대체)는 시장 코어로 따로 표시합니다.</CardDescription>
          {(day.targetNames ?? []).some(ticker => !day.holdings.some(item => item.ticker === ticker)) && <CardDescription>목표 종목 중 미보유: {(day.targetNames ?? []).filter(ticker => !day.holdings.some(item => item.ticker === ticker)).join(" · ")}. 배정금액으로 1주를 살 수 없으면 해당 금액은 현금으로 남깁니다.</CardDescription>}</CardHeader>
          {!day.holdings.length ? <p className="m-0 text-sm text-muted-foreground">아직 체결된 보유 종목이 없습니다. 주문 대기 또는 1주 매수에 필요한 금액 부족으로 현금을 보유하고 있습니다.</p> : <Table minWidth={980} stack><THead><Tr><Th>종목</Th><Th>구분</Th><Th className="text-right">비중</Th><Th>최초 매수일 / 최근 매수일</Th><Th className="text-right">수량</Th><Th className="text-right">평균매수단가</Th><Th className="text-right">기준 종가</Th><Th className="text-right">매수원가</Th><Th className="text-right">평가액</Th><Th className="text-right">평가손익</Th><Th className="text-right">수익률</Th></Tr></THead><TBody>
            {[...day.holdings].sort((a, b) => { const order = (t: string) => isCore(t) ? 0 : isCashEtf(t) ? 2 : 1; return order(a.ticker) - order(b.ticker) || b.value - a.value; }).map(item => <Tr key={item.ticker}><Td><strong className={cn(isCore(item.ticker) && "text-[#4f6d8f]", isCashEtf(item.ticker) && "text-[#9a6a12]")}>{item.ticker}</strong><small>{item.name}</small></Td><Td>{isCore(item.ticker) ? "시장 ETF(코어)" : isCashEtf(item.ticker) ? "현금 대체(단기국채 ETF)" : "개별 주식"}</Td><Td className="text-right">{share(item.value / day.equity)}</Td><Td>{item.firstBuyDate}<small>{item.lastBuyDate}</small></Td><Td className="text-right">{item.shares}주</Td><Td className="text-right">{money(item.cost / item.shares)}</Td><Td className="text-right">{money(item.close)}</Td><Td className="text-right">{money(item.cost)}</Td><Td className="text-right">{money(item.value)}</Td><Td className={cn("text-right font-semibold", tone(item.pnl))}>{signed(item.pnl)}</Td><Td className={cn("text-right", tone(item.returnRate))}>{pct(item.returnRate)}</Td></Tr>)}
            <Tr className="bg-muted/60"><Td><strong>현금</strong></Td><Td>현금</Td><Td className="text-right">{share(day.cash / day.equity)}</Td><Td colSpan={5}>—</Td><Td className="text-right">{money(day.cash)}</Td><Td colSpan={2}>—</Td></Tr>
          </TBody></Table>}
        </Card>
        <Card><CardHeader><CardTitle>매수·매도 내역</CardTitle><CardDescription>매매는 가상 체결이며, 편도 거래비용 0.10%를 반영합니다. 날짜는 미국 체결 거래일입니다.</CardDescription></CardHeader>
          {!visibleTrades.length ? <p className="m-0 text-sm text-muted-foreground">체결 내역이 없습니다.</p> : <Table minWidth={920} stack><THead><Tr><Th>체결일</Th><Th>종목</Th><Th>매매</Th><Th className="text-right">수량</Th><Th className="text-right">체결가</Th><Th className="text-right">거래금액</Th><Th className="text-right">거래비용</Th><Th className="text-right">실현손익</Th><Th>변경 사유 / 판단 기준일</Th></Tr></THead><TBody>{[...visibleTrades].reverse().map(item => <Tr key={item.id}><Td>{item.executionDate}</Td><Td className="font-semibold">{item.ticker}</Td><Td className={item.side === "BUY" ? "text-buy" : "text-sell"}>{item.side === "BUY" ? "매수" : "매도"}</Td><Td className="text-right">{item.shares}주</Td><Td className="text-right">{money(item.price)}</Td><Td className="text-right">{money(item.shares * item.price)}</Td><Td className="text-right">{money(item.fee)}</Td><Td className={cn("text-right", item.side === "SELL" && tone(item.realizedPnl))}>{item.side === "SELL" ? signed(item.realizedPnl) : "—"}</Td><Td className="min-w-56 whitespace-normal">{item.reason}<small>미국 {item.signalDate} 종가</small></Td></Tr>)}</TBody></Table>}
        </Card>
        <Card><CardHeader><CardTitle>일별 자산 기록</CardTitle></CardHeader><Table minWidth={900} stack><THead><Tr><Th>한국 보고일</Th><Th>미국장 기준일</Th><Th className="text-right">총자산</Th><Th className="text-right">현금</Th><Th className="text-right">현금 비중</Th><Th className="text-right">단기국채 BIL 비중</Th><Th className="text-right">S&amp;P 500 ETF 비중</Th><Th className="text-right">총손익</Th><Th className="text-right">수익률</Th><Th className="text-right">체결</Th></Tr></THead><TBody>{[...visibleDays].reverse().map(item => { const mix = allocation(item); return <Tr key={item.reportDate}><Td><Button variant="link" onClick={() => setViewDate(item.reportDate)}>{item.reportDate}</Button></Td><Td>{item.marketDate}</Td><Td className="text-right">{money(item.equity)}</Td><Td className="text-right">{money(item.cash)}</Td><Td className="text-right">{share(mix.cash)}</Td><Td className="text-right">{share(mix.bil)}</Td><Td className="text-right">{share(mix.ivv)}</Td><Td className={cn("text-right", tone(item.totalPnl))}>{signed(item.totalPnl)}</Td><Td className={cn("text-right", tone(item.returnRate))}>{pct(item.returnRate)}</Td><Td className="text-right">{item.trades.length}건</Td></Tr>; })}</TBody></Table></Card>
        <Button variant="destructive" className="self-start" disabled={busy} onClick={() => {
          if (!window.confirm(`현재 ${info.label.split(" ")[0]} 계좌를 백업 보관하고 새 시작일·투자금·현금 비중으로 시작할까요?`)) return;
          try { localStorage.setItem(`${accountKey(strategy)}.previous`, JSON.stringify(account)); localStorage.removeItem(accountKey(strategy)); setAccounts(previous => ({ ...previous, [strategy]: null })); setViewDate(""); }
          catch { setError("기존 계좌를 보존하지 못해 새 계좌 전환을 중단했습니다."); }
        }}>기존 계좌를 보관하고 새로 시작</Button>
      </>}
      <p className="m-0 text-xs text-muted-foreground">계좌는 이 브라우저에 매매법별로 따로 저장됩니다. 새 보고서는 날짜순으로 이어서 처리하며, 이미 기록한 체결은 새로고침으로 중복 실행하거나 과거 가격 개정으로 다시 쓰지 않습니다. 과거 보고서에 기반한 재구성 결과입니다.</p>
      <PageNotes kind="portfolio" />
  </AppShell>;
}

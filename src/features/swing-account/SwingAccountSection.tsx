import { useEffect, useState } from "react";

import type { MarketReportBundle } from "../../api/marketReports";
import { loadSwingAccount, loadSwingSession, type SwingAccount, type SwingPosition, type SwingSession, type SwingTrade } from "../../api/swingAccount";
import { Link } from "../../app/navigation";
import RecentRows from "../../components/RecentRows";
import { Card, CardDescription, CardHeader, CardTitle } from "../../components/ui/card";
import { Alert, Badge } from "../../components/ui/feedback";
import { Field, NativeSelect } from "../../components/ui/form";
import { Table, TBody, THead, Td, Th, Tr } from "../../components/ui/table";
import { cn } from "../../lib/utils";
import SpyComparison from "./SpyComparison";
import FollowCard from "./FollowCard";
import HoldingsPie from "./HoldingsPie";
import IntradayChart from "./IntradayChart";
import { markPrice, openLotBefore, unrealized, valuation } from "./valuation";

const money = (value: number) => `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const price = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = (value: number) => `${value >= 0 ? "+" : "−"}${Math.abs(value * 100).toFixed(2)}%`;
const signed = (value: number) => `${value >= 0 ? "+" : "−"}${money(Math.abs(value))}`;
const tone = (value: number) => (value > 0 ? "text-up" : value < 0 ? "text-down" : "");
const nyDate = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(iso));
/** Times are shown on the session's own clock (New York). */
const nyTime = (iso: string | null) => (iso ? new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso)) : "—");

const RULES = [
  ["국면", "S&P 500의 50일·200일선, 52주 고점 대비 낙폭, VIX로 추세 상승 · 보합 · 하락·완만 · 하락·공포를 나누고, 같은 판정이 3거래일 이어질 때 국면을 바꿈"],
  ["매수", "장 시작(첫 5분 봉 시가)에 종목당 최대 $2,000 × 국면 비중만큼 매수 · 추세 상승은 50일선 위 60일 수익률 상위 ETF 3개, 보합은 200일선 위 5일 하락폭 상위 ETF 3개(리포트 비중), 하락·완만은 이미 강한 종목을 뺀 매매 리포트 우선 후보(×0.5), 하락·공포는 4거래일째부터 베타가 크고 깊게 빠진 ETF 3개(×1.33) · 하락 추세 날에는 돌파 셋업을 사지 않음"],
  ["비중 확대", "끝난 거래가 20건 이상이고 최근 20건의 손익비(번 돈 ÷ 잃은 돈)가 1.2 이상이면 매수 금액을 1.5배로 늘리고, 1.0 아래로 내려가면 원래 금액으로 되돌림"],
  ["확인", "1시간마다 5분 봉의 고가·저가로 손절선·익절선 도달 여부를 확인해 그 가격에 체결"],
  ["익절", "1차(ATR 2배)에서 절반 매도(1주만 있으면 전량) → MDD·2차 중 가까운 가격에서 나머지 매도, 그 전에 최고 종가 −3 ATR이면 정리 · 추세 상승 국면인 날은 2차 목표 없이 최고 종가 −4 ATR에서만 정리"],
  ["보유", "10거래일 안에 1차 미도달 시 종가 정리, 최대 20거래일 · 거래비용 편도 0.1%"],
] as const;

function Summary({ account }: { account: SwingAccount }) {
  const realized = account.trades.reduce((sum, trade) => sum + (trade.side === "SELL" ? trade.realizedPnl : 0), 0);
  const { equity, stocks, unrealized: open, returnRate, asOf } = valuation(account);
  const basis = asOf == null ? "가격 기록 전" : asOf.length === 10 ? `${asOf} 장 종료 기준` : `${nyDate(asOf)} ${nyTime(asOf)} 시세 기준`;
  const cost = account.positions.reduce((sum, position) => sum + position.cost, 0);
  const metric = "fact";
  return (
    <section className="facts grid-cols-2 lg:grid-cols-4" aria-label="계좌 요약">
      <div className={metric}><span className="text-xs text-muted-foreground">총자산</span>
        <strong className="text-xl font-extrabold tracking-tight tabular-nums">{money(equity)}</strong><small className="text-xs text-muted-foreground">초기 대비 {pct(returnRate)} · {basis}</small></div>
      <div className={metric}><span className="text-xs text-muted-foreground">평가손익</span>
        <strong className={cn("text-xl font-extrabold tracking-tight tabular-nums", tone(open))}><span className="whitespace-nowrap">{signed(open)}</span> <span className="text-sm whitespace-nowrap">({pct(open / account.initialCash)})</span></strong>
        <small className="text-xs text-muted-foreground">보유 {account.positions.length}종목 · 초기 자금 대비{cost > 0 && ` · 보유 원가 대비 ${pct(open / cost)}`}</small></div>
      <div className={metric}><span className="text-xs text-muted-foreground">현금</span>
        <strong className="text-xl font-extrabold tracking-tight tabular-nums">{money(account.cash)}</strong><small className="text-xs text-muted-foreground">주식 평가 {money(stocks)}</small></div>
      <div className={metric}><span className="text-xs text-muted-foreground">실현손익</span>
        <strong className={cn("text-xl font-extrabold tracking-tight tabular-nums", tone(realized))}><span className="whitespace-nowrap">{signed(realized)}</span> <span className="text-sm whitespace-nowrap">({pct(realized / account.initialCash)})</span></strong>
        <small className="text-xs text-muted-foreground">매도 {account.trades.filter((trade) => trade.side === "SELL").length}건 · 초기 자금 대비 · 수수료 차감</small></div>
    </section>
  );
}

function RebuiltNote({ account }: { account: SwingAccount }) {
  const previous = account.rebuilt?.previousReturnRate;
  return (
    <p className="m-0 text-sm text-muted-foreground">
      지금 매매 규칙으로 시작일({account.startDate})부터 다시 계산한 기록입니다. 규칙이 바뀌기 전 방식이 섞여 있던 이전 기록은
      {typeof previous === "number" ? ` 수익률 ${pct(previous)}였습니다.` : " 따로 보관했습니다."}
    </p>
  );
}

function Positions({ positions }: { positions: SwingPosition[] }) {
  if (!positions.length) return <p className="m-0 text-sm text-muted-foreground">보유 종목이 없습니다.</p>;
  return (
    <Table minWidth={880} stack>
      <THead><Tr><Th>종목</Th><Th>매수일</Th><Th className="text-right">매수가 · 수량</Th><Th className="text-right">현재가 · 평가손익</Th><Th className="text-right">손절</Th><Th className="text-right">익절(1차 · MDD · 2차)</Th><Th className="text-right">보유</Th></Tr></THead>
      <TBody>{positions.map((item) => (
        <Tr key={item.ticker}>
          <Td><Link href={`/stocks/${encodeURIComponent(item.ticker)}`} className="font-semibold">{item.ticker}</Link> <span className="text-xs text-muted-foreground">{item.name}</span>
            {item.firstHit && <Badge variant="buy" className="ml-1">1차 도달</Badge>}</Td>
          <Td>{item.entryDate}</Td>
          <Td className="text-right tabular-nums">{price(item.entryPrice)} · {item.shares}주</Td>
          <Td className={cn("text-right tabular-nums", tone(unrealized(item)))}>{price(markPrice(item))} · {signed(unrealized(item))}</Td>
          <Td className="text-right tabular-nums text-destructive">{price(item.stop)}</Td>
          <Td className="text-right tabular-nums text-success">{price(item.target1)} · {item.mddTarget ? price(item.mddTarget) : "—"} · {price(item.target2)}</Td>
          <Td className="text-right tabular-nums">{item.sessionsHeld}거래일</Td>
        </Tr>
      ))}</TBody>
    </Table>
  );
}

/** `trades` newest first. */
function Trades({ trades, empty }: { trades: SwingTrade[]; empty: string }) {
  if (!trades.length) return <p className="m-0 text-sm text-muted-foreground">{empty}</p>;
  return (
    <Table minWidth={760} stack>
      <THead><Tr><Th>체결</Th><Th>종목</Th><Th>매매</Th><Th className="text-right">수량 · 체결가</Th><Th className="text-right">실현손익</Th><Th>사유</Th></Tr></THead>
      <TBody>{trades.map((trade) => (
        <Tr key={trade.id}>
          <Td className="tabular-nums">{trade.date} {nyTime(trade.at)}</Td>
          <Td className="font-semibold">{trade.ticker}</Td>
          <Td className={trade.side === "BUY" ? "text-buy" : "text-sell"}>{trade.side === "BUY" ? "매수" : "매도"}</Td>
          <Td className="text-right tabular-nums">{trade.shares}주 · {price(trade.price)}</Td>
          <Td className={cn("text-right tabular-nums", trade.side === "SELL" && tone(trade.realizedPnl))}>{trade.side === "SELL" ? signed(trade.realizedPnl) : "—"}</Td>
          <Td>{trade.reason}</Td>
        </Tr>
      ))}</TBody>
    </Table>
  );
}

/** "12-08" from a session date, for short labels (no conversion). */
const monthDay = (date: string) => date.slice(5);

/** Levels for a ticker's chart: from the held position, else from the session's candidate list; plus the
 * buy price of a lot carried in from an earlier session, so the chart shows where it was bought. */
function levelsFor(ticker: string, session: SwingSession, account: SwingAccount) {
  const lot = openLotBefore(account.trades, ticker, session.date);
  const entry = lot ? [{ price: lot.price, label: `매수 ${monthDay(lot.date)}`, tone: "entry" as const }] : [];
  const held = account.positions.find((item) => item.ticker === ticker && item.entryDate <= session.date);
  // A lot bought earlier and since sold kept its own buy-day levels, which the account no longer holds;
  // the session's candidate levels come from another report, so they are not drawn for it.
  const source = held ?? (lot ? undefined : session.candidates.find((item) => item.ticker === ticker));
  if (!source) return entry;
  return [...entry,
    { price: source.stop, label: "손절", tone: "stop" as const },
    { price: source.target1, label: "1차", tone: "target" as const },
    ...(source.mddTarget ? [{ price: source.mddTarget, label: "MDD", tone: "target" as const }] : []),
    { price: source.target2, label: "2차", tone: "target" as const },
  ];
}

/** Where the shares on this chart came from: a lot carried in from an earlier session, else today's buy. */
function LotNote({ ticker, session, account }: { ticker: string; session: SwingSession; account: SwingAccount }) {
  const lot = openLotBefore(account.trades, ticker, session.date);
  const today = session.trades.filter((trade) => trade.ticker === ticker);
  const sold = today.filter((trade) => trade.side === "SELL").reduce((sum, trade) => sum + trade.shares, 0);
  const bought = today.find((trade) => trade.side === "BUY");
  const held = (lot?.shares ?? 0) + (bought?.shares ?? 0) - sold;
  const origin = lot ? `${lot.date} 매수 ${lot.shares}주 @ ${price(lot.price)}` : bought ? `이날 ${nyTime(bought.at)} 매수 ${bought.shares}주 @ ${price(bought.price)}` : null;
  if (!origin) return null;
  const last = session.bars[ticker]?.at(-1)?.[4];
  const pnl = lot && last != null && held > 0 ? ` · 마지막 봉 종가 ${price(last)}, 매수가 대비 ${pct(last / lot.price - 1)}` : "";
  const after = held > 0 ? `장 마감 보유 ${held}주` : "이날 전량 매도";
  return <p className="m-0 text-xs text-muted-foreground" data-testid="lot-note">{origin}{sold ? ` → 이날 ${sold}주 매도` : ""} · {after}{pnl}</p>;
}

function SessionView({ session, account }: { session: SwingSession; account: SwingAccount }) {
  const tickers = Object.keys(session.bars);
  return (
    <div className="grid gap-4">
      <ol aria-label="갱신 단계" className="m-0 flex list-none flex-wrap gap-2 p-0 text-sm">
        <li className="border-l-2 border-primary px-3">매수 {nyTime(session.stages.open)}</li>
        <li className="border-l-2 border-primary px-3">확인 {session.stages.checks.length}회{session.stages.checks.length ? ` (마지막 ${nyTime(session.stages.checks.at(-1)!)})` : ""}</li>
        <li className="border-l-2 border-primary px-3">장 종료 {session.closed ? nyTime(session.stages.close) : "대기"}</li>
      </ol>
      {session.note && <p className="m-0 text-sm text-muted-foreground">{session.note}</p>}
      {session.candidates.length > 0 && (
        <ul aria-label="이 거래일의 후보" className="m-0 flex list-none flex-wrap gap-1.5 p-0">
          {session.candidates.map((item) => (
            <li key={item.ticker}><Badge variant={item.skipped ? "default" : "buy"}>{item.ticker} {item.skipped ? `· ${item.skipped}` : "· 매수"}</Badge></li>
          ))}
        </ul>
      )}
      {session.closed
        ? tickers.map((ticker) => (
          <div key={ticker} className="grid gap-1">
            <h3 className="m-0 text-sm font-semibold">{ticker}</h3>
            <LotNote ticker={ticker} session={session} account={account} />
            <IntradayChart ticker={ticker} bars={session.bars[ticker]} trades={session.trades.filter((trade) => trade.ticker === ticker)} levels={levelsFor(ticker, session, account)} />
          </div>
        ))
        : <p className="m-0 text-sm text-muted-foreground">5분 봉 차트는 장 종료 후 갱신에서 저장됩니다.</p>}
      <Trades trades={[...session.trades].reverse()} empty="이 거래일의 체결이 없습니다." />
    </div>
  );
}

export interface SwingAccountState { account: SwingAccount | null | undefined; error: string }

/** The swing mock account (undefined while loading, null before its first session or on error). */
export function useSwingAccount(): SwingAccountState {
  const [state, setState] = useState<SwingAccountState>({ account: undefined, error: "" });
  useEffect(() => {
    let live = true;
    loadSwingAccount()
      .then((account) => { if (live) setState({ account, error: "" }); })
      .catch((caught: unknown) => { if (live) setState({ account: null, error: caught instanceof Error ? caught.message : "계좌를 불러오지 못했습니다." }); });
    return () => { live = false; };
  }, []);
  return state;
}

/** The session shown first: the report's trade date when the account traded it, else the latest session. */
function firstDay(account: SwingAccount, preferred?: string | null): string {
  return preferred && account.sessions.includes(preferred) ? preferred : account.sessions.at(-1) ?? "";
}

function SessionCard({ account, initialDay }: { account: SwingAccount; initialDay?: string | null }) {
  const [day, setDay] = useState(() => firstDay(account, initialDay));
  const [session, setSession] = useState<SwingSession | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!day) return;
    let live = true;
    setSession(null);
    loadSwingSession(day)
      .then((value) => { if (live) setSession(value); })
      .catch((caught: unknown) => { if (live) setError(caught instanceof Error ? caught.message : "거래일 기록을 불러오지 못했습니다."); });
    return () => { live = false; };
  }, [day]);
  return (
    <Card className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <CardHeader className="mb-0"><CardTitle>거래일 기록</CardTitle><CardDescription>5분 봉 위에 매수(B)·매도(S) 지점을 표시합니다.</CardDescription></CardHeader>
        <Field className="w-full sm:w-56">거래일<NativeSelect aria-label="거래일" value={day} onChange={(event) => setDay(event.target.value)}>
          {[...account.sessions].reverse().map((item) => <option key={item} value={item}>미국장 {item}</option>)}
        </NativeSelect></Field>
      </div>
      {error && <Alert role="alert" variant="destructive">{error}</Alert>}
      {session ? <SessionView session={session} account={account} /> : !error && <p role="status" className="m-0 text-sm text-muted-foreground">거래일 기록을 불러오는 중…</p>}
    </Card>
  );
}

/** ① 모의계좌 결과: the account's value, its comparison with SPY and what it holds now. */
export function SwingAccountResult({ account, error }: SwingAccountState) {
  if (error) return <Alert role="alert" variant="destructive">{error}</Alert>;
  if (account === undefined) return <p role="status" className="m-0 text-sm text-muted-foreground">계좌를 불러오는 중…</p>;
  if (account === null) {
    return (
      <Card><CardHeader className="mb-0"><CardTitle>아직 기록이 없습니다</CardTitle>
        <CardDescription>첫 거래일 장 시작(미 동부시간 09:35 무렵) 매수 후 기록이 표시됩니다.</CardDescription></CardHeader></Card>
    );
  }
  return (
    <>
      <Summary account={account} />
      <SpyComparison account={account} />
      {account.rebuilt && <RebuiltNote account={account} />}
      <Card className="flex flex-col gap-3"><CardHeader className="mb-0"><CardTitle>보유 종목</CardTitle>
        <CardDescription>시작 {account.startDate} · 손절·익절 가격은 매수한 날의 매매 리포트 기준</CardDescription></CardHeader>
        <HoldingsPie account={account} />
        <Positions positions={account.positions} /></Card>
    </>
  );
}

type RecordsProps = { account: SwingAccount; report: MarketReportBundle | null; initialDay?: string | null };

/** ④ 따라 하기와 거래 기록: the follow calculator, each session's chart, every fill and the full rules. */
export function SwingAccountRecords({ account, report, initialDay }: RecordsProps) {
  return (
    <>
      <FollowCard account={account} report={report} />
      <SessionCard key={initialDay ?? ""} account={account} initialDay={initialDay} />
      <Card className="flex flex-col gap-3"><CardHeader className="mb-0"><CardTitle>전체 체결 내역</CardTitle></CardHeader>
        <RecentRows items={account.trades} noun="체결">{(rows) => <Trades trades={rows} empty="아직 체결이 없습니다." />}</RecentRows></Card>
      <details className="border-y py-4 text-sm">
        <summary className="cursor-pointer font-semibold">계좌의 매매 규칙 전체</summary>
        <ul className="m-0 mt-2 grid list-none gap-1 p-0" aria-label="매매 규칙">
          {RULES.map(([label, text]) => <li key={label}><strong className="mr-1.5">{label}</strong><span className="text-muted-foreground">{text}</span></li>)}
        </ul>
      </details>
    </>
  );
}

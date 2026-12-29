import { Crosshair } from "lucide-react";
import { Fragment, useEffect, useState } from "react";

import type { MarketReportBundle } from "../../api/marketReports";
import { loadSwingSession, type SwingAccount, type SwingSession } from "../../api/swingAccount";
import { Link } from "../../app/navigation";
import { Card, CardDescription, CardHeader, CardTitle } from "../../components/ui/card";
import { Badge } from "../../components/ui/feedback";
import { Table, TBody, THead, Td, Th, Tr } from "../../components/ui/table";
import { koreanDate } from "../market-report/reportFormat";
import { followBuys, planIsAhead } from "../swing-account/followPlan";
import type { SwingPlan, SwingPlanItem } from "../swing-account/swingPlan";
import CandleChart from "./CandleChart";
import { PHASE_RULES, REBOUND_RULE, WARNING_RULE } from "./PhaseCard";
import { price } from "./swingDisplay";

/** Why these are the day's targets: the branch swingPlan took. */
function sourceText(report: MarketReportBundle): string {
  const phase = report.marketPhase;
  if (!phase) return "매매 리포트 우선 후보";
  if (phase.warning?.on && phase.phase !== "하락·공포") return `경고일이라 ${phase.phase} 국면 후보 대신 방어 ETF(금·달러·유틸리티)`;
  if (phase.phase === "하락·완만" && phase.rebound?.on) return "하락·완만 반등 신호가 켜져, 섹터 ETF 중 50일선 위 60일 수익률 상위 3개";
  if (phase.phase === "하락·완만") {
    return `${PHASE_RULES[phase.phase].pick}${phase.excluded.length ? ` (이미 강해서 뺀 종목: ${phase.excluded.join(", ")})` : ""}`;
  }
  return PHASE_RULES[phase.phase].pick;
}

function emptyText(report: MarketReportBundle): string {
  const phase = report.marketPhase;
  if (phase?.phase === "하락·공포" && phase.age <= phase.fearWaitSessions) return `하락·공포 국면 ${phase.age}일째로, ${phase.fearWaitSessions}일째까지는 사지 않습니다.`;
  return "조건을 채운 종목이 없어 이 매매일에는 사지 않습니다.";
}

/** What the account does with each target: planned buy (and skip reasons) before the session, the record after it. */
function useAccountStatus(plan: SwingPlan, report: MarketReportBundle, account: SwingAccount | null | undefined): Map<string, string> {
  const traded = !!account && plan.tradeDate !== null && account.sessions.includes(plan.tradeDate);
  const [session, setSession] = useState<SwingSession | null>(null);
  useEffect(() => {
    if (!traded || !plan.tradeDate) return;
    let live = true;
    loadSwingSession(plan.tradeDate).then((value) => { if (live) setSession(value); }).catch(() => { if (live) setSession(null); });
    return () => { live = false; };
  }, [traded, plan.tradeDate]);
  if (!account) return new Map();
  if (planIsAhead(plan, account)) {
    const state = String(report.summary.state?.state ?? "") || null;
    return new Map(followBuys(plan, account, account.initialCash, state).items.map((item) => [item.ticker, item.skip ?? `장 시작 매수 예정 (약 ${item.shares}주)`]));
  }
  if (!traded) return new Map(plan.candidates.map((item) => [item.ticker, "계좌 시작 전"]));
  if (!session) return new Map();
  const bought = new Map(session.trades.filter((trade) => trade.side === "BUY").map((trade) => [trade.ticker, trade]));
  return new Map(session.candidates.map((item) => {
    const buy = bought.get(item.ticker);
    return [item.ticker, buy ? `매수 ${buy.shares}주 @ ${price(buy.price)}` : `사지 않음 · ${item.skipped ?? "—"}`];
  }));
}

function TargetRow({ item, status, trail, open, onToggle }: { item: SwingPlanItem; status?: string; trail: boolean; open: boolean; onToggle: () => void }) {
  const done = status?.startsWith("매수") || status?.startsWith("장 시작");
  return (
    <Tr>
      <Td className="whitespace-normal">
        <button type="button" onClick={onToggle} aria-expanded={open}
          className="cursor-pointer border-0 bg-transparent p-0 text-left font-semibold text-primary underline-offset-2 hover:underline">
          {item.ticker} <span aria-hidden="true">{open ? "▾" : "▸"}</span>
        </button>
        <small className="block text-xs text-muted-foreground">{item.name} · {item.setup}</small>
      </Td>
      <Td className="text-right tabular-nums">{price(item.reference)}</Td>
      <Td className="text-right tabular-nums text-destructive">{price(item.stop)}<small className="block text-xs text-muted-foreground">{item.stopBasis}</small></Td>
      <Td className="text-right tabular-nums text-success">{price(item.target1)}</Td>
      <Td className="text-right tabular-nums text-success">{trail ? "추적 매도" : price(item.mddTarget && item.mddTarget > item.target1 ? Math.min(item.mddTarget, item.target2) : item.target2)}</Td>
      <Td className="whitespace-normal">{status ? <Badge variant={done ? "buy" : "default"}>{status}</Badge> : "—"}</Td>
    </Tr>
  );
}

/** ③ 매매 대상: exactly the list the swing account buys from this report (swingPlan), with what the account did. */
export default function TargetsCard({ report, plan, account }: { report: MarketReportBundle; plan: SwingPlan; account: SwingAccount | null | undefined }) {
  const [open, setOpen] = useState<string | null>(null);
  const status = useAccountStatus(plan, report, account);
  const trail = plan.phase === "추세 상승";
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Crosshair className="size-4 text-primary" />③ 매매 대상</CardTitle>
        <CardDescription>매매일 {koreanDate(report.tradeDate ?? "")} 장 시작에 계좌가 사는 목록입니다. 기준가는 미국장 {koreanDate(report.marketDate)} 종가이고, 티커를 누르면 차트가 열립니다.</CardDescription>
      </CardHeader>
      <p className="m-0 mb-3 text-sm"><strong>고른 기준</strong> · {sourceText(report)}</p>
      {plan.candidates.length === 0
        ? <p className="m-0 text-sm">{emptyText(report)}</p>
        : (
          <Table minWidth={760} stack>
            <THead><Tr><Th>종목</Th><Th className="text-right">기준가</Th><Th className="text-right">손절</Th><Th className="text-right">1차 익절(절반)</Th><Th className="text-right">나머지 익절</Th><Th>계좌에서</Th></Tr></THead>
            <TBody>{plan.candidates.map((item) => (
              <Fragment key={item.ticker}>
                <TargetRow item={item} status={status.get(item.ticker)} trail={trail} open={open === item.ticker} onToggle={() => setOpen((current) => (current === item.ticker ? null : item.ticker))} />
                {open === item.ticker && (
                  <Tr><Td colSpan={6} className="whitespace-normal bg-muted/30">
                    {report.tradeCandles?.[item.ticker]?.length
                      ? <CandleChart ticker={item.ticker} bars={report.tradeCandles[item.ticker]} stop={item.stop} stopLabel={item.stopBasis}
                        targets={[{ price: item.target1, label: "1차 익절" }, ...(trail ? [] : [{ price: item.target2, label: "2차 익절" }])]} />
                      : <p className="m-0 text-sm text-muted-foreground">이 리포트에는 {item.ticker}의 캔들 자료가 없습니다.</p>}
                    <Link href={`/stocks/${encodeURIComponent(item.ticker)}`} className="mt-1 inline-block text-xs">{item.ticker} 종목 화면으로 이동</Link>
                  </Td></Tr>
                )}
              </Fragment>
            ))}</TBody>
          </Table>
        )}
      <details className="mt-3 text-xs text-muted-foreground">
        <summary className="cursor-pointer">국면별로 고르는 기준</summary>
        <ul className="m-0 mt-1 grid list-disc gap-1 pl-4">
          {Object.entries(PHASE_RULES).map(([name, rule]) => <li key={name}><strong className="text-foreground">{name}</strong> · {rule.pick}</li>)}
          <li>{REBOUND_RULE}.</li>
          <li>{WARNING_RULE}.</li>
        </ul>
      </details>
    </Card>
  );
}

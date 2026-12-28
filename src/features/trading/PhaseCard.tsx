import { Layers } from "lucide-react";

import type { MarketPhase, MarketReportBundle, PhaseName, PhaseRebound, PhaseWarning } from "../../api/marketReports";
import { Link } from "../../app/navigation";
import { Card, CardDescription, CardHeader, CardTitle } from "../../components/ui/card";
import { Badge } from "../../components/ui/feedback";
import { Table, TBody, THead, Td, Th, Tr } from "../../components/ui/table";
import { koreanDate, pct } from "../market-report/reportFormat";
import { price } from "./swingDisplay";

/** What each phase means and how the swing account trades it (market_report_pipeline/market_phase.py). */
export const PHASE_RULES: Record<PhaseName, { when: string; pick: string; size: string; exit: string }> = {
  "추세 상승": {
    when: "S&P 500이 50일·200일선 위, 52주 고점 대비 −5% 이내이고 50일선보다 2.8% 넘게 위",
    pick: "섹터·테마 ETF 19개 중 50일선 위에서 60일 수익률이 가장 높은 3개",
    size: "매매 리포트의 진입 규모 그대로",
    exit: "1차 익절(+2 ATR) 후 나머지는 최고 종가 −4 ATR 추적 매도만 (2차 목표 없음)",
  },
  "보합": {
    when: "상승 추세도 하락 추세도 아닌 날",
    pick: "섹터·테마 ETF 19개 중 200일선 위에서 5일 하락폭이 가장 큰 3개",
    size: "매매 리포트의 진입 규모 그대로",
    exit: "기본 규칙: 1차 +2 ATR 절반, 2차 +4 ATR, 추적 −3 ATR",
  },
  "하락·완만": {
    when: "S&P 500이 50일·200일선 아래이거나 52주 고점 대비 −10% 이하, VIX 25 미만",
    pick: "매매 리포트 우선 후보 중 이미 강한 종목(구성 종목 상위 20%의 60일 수익률·50일선 이격) 제외. 반등 신호(20일선 위 종목 비율이 10거래일 전보다 20%p 이상 늘거나 달러 UUP가 20일 평균 아래)가 켜진 날은 대신 섹터 ETF 11개 중 50일선 위에서 60일 수익률이 가장 높은 3개",
    size: "평소의 ×0.5",
    exit: "기본 규칙",
  },
  "하락·공포": {
    when: "하락 추세 조건에 VIX 25 이상",
    pick: "국면 3일째까지는 신규 매수 없음, 4일째부터 베타가 크고 고점 대비 깊게 빠진 ETF 3개",
    size: "평소의 ×1.33",
    exit: "기본 규칙",
  },
};

const PHASE_BADGE: Record<PhaseName, "buy" | "primary" | "warning" | "sell"> = {
  "추세 상승": "buy", "보합": "primary", "하락·완만": "warning", "하락·공포": "sell",
};

export function PhaseBadge({ phase }: { phase: PhaseName }) {
  return <Badge variant={PHASE_BADGE[phase]}>{phase}</Badge>;
}

function sizeText(phase: MarketPhase): string {
  return phase.sizeMultiplier === null ? "매매 리포트의 진입 규모" : `평소의 ×${phase.sizeMultiplier}`;
}

function Inputs({ phase }: { phase: MarketPhase }) {
  const { gap50, gap200, drawdown, vix } = phase.inputs;
  return (
    <p className="m-0 text-xs text-muted-foreground tabular-nums">
      S&P 500 50일선 대비 {pct(gap50)} · 200일선 대비 {pct(gap200)} · 52주 고점 대비 {pct(drawdown)} · VIX {vix.toFixed(1)}
    </p>
  );
}

function reboundText(rebound: PhaseRebound): string {
  const breadth = rebound.breadth === null ? "—" : `${(rebound.breadth * 100).toFixed(0)}%`;
  const change = rebound.breadthChange === null ? "—" : `${rebound.breadthChange >= 0 ? "+" : "−"}${Math.abs(rebound.breadthChange * 100).toFixed(0)}%p`;
  const dollar = rebound.dollarBelowAvg === null ? "확인 불가" : rebound.dollarBelowAvg ? "20일 평균 아래" : "20일 평균 위";
  return `반등 신호 ${rebound.on ? "켜짐" : "꺼짐"} · 20일선 위 종목 ${breadth} (10거래일 변화 ${change}) · 달러(UUP) ${dollar}`;
}

/** The R3 warning rule in one sentence (shown under every phase's own rule). */
export const WARNING_RULE =
  "경고일: 시장이 조용한 날(VIX나 SPY 20일 변동성이 1년 중 하위 20%, 또는 SPY가 1년 고점 2% 이내이고 VIX 16 미만)에 소형주 약세(러셀2000이 S&P 500보다 20거래일 1.52% 이상 뒤처짐)·금 상승(금 선물 20거래일 +3.17% 초과)·오래된 평온(VIX 20 이상 이후 44거래일 초과) 중 2개 이상이면, 하락·공포를 뺀 국면은 국면 후보 대신 금(GLD)·달러(UUP)·유틸리티(XLU) ETF를 국면 규모로 봅니다";

function warningText(warning: PhaseWarning): string {
  const change = (value: number | null) => (value === null ? "—" : pct(value));
  const signs = [warning.signs.smallCap && "소형주 약세", warning.signs.gold && "금 상승", warning.signs.calm && "오래된 평온"].filter(Boolean);
  return `경고 ${warning.on ? "켜짐" : "꺼짐"} · 조용한 날 ${warning.quiet ? `예(${warning.quietBy.join(", ")})` : "아니오"} · 신호 ${signs.length}개${signs.length ? `(${signs.join(", ")})` : ""} · 러셀2000÷S&P 500 20일 ${change(warning.smallCapChange)} · 금 20일 ${change(warning.goldChange)} · VIX 20 이상 이후 ${warning.calmSessions}거래일`;
}

function Picks({ phase }: { phase: MarketPhase }) {
  const warning = phase.warning ?? null;
  if (warning?.on && phase.phase !== "하락·공포") {
    return (
      <>
        <p className="m-0 text-xs text-muted-foreground tabular-nums">{warningText(warning)}</p>
        <p className="m-0 text-sm">경고일이라, 오늘은 국면 후보 대신 아래 방어 ETF를 {sizeText(phase)}로 봅니다.</p>
        <EtfTable phase={phase} />
      </>
    );
  }
  return (
    <>
      {warning && <p className="m-0 text-xs text-muted-foreground tabular-nums">{warningText(warning)}</p>}
      <PhasePicks phase={phase} />
    </>
  );
}

function PhasePicks({ phase }: { phase: MarketPhase }) {
  const rebound = phase.phase === "하락·완만" ? phase.rebound ?? null : null;
  if (phase.phase === "하락·완만" && !rebound?.on) {
    return (
      <>
        {rebound && <p className="m-0 text-xs text-muted-foreground tabular-nums">{reboundText(rebound)}</p>}
        <p className="m-0 text-sm">
          아래 스윙 후보 중 우선 후보를 평소 절반 규모로 봅니다.
          {phase.excluded.length > 0 ? ` 이미 강한 종목으로 빠지는 후보: ${phase.excluded.join(", ")}.` : " 이미 강해서 빠지는 후보는 없습니다."}
        </p>
      </>
    );
  }
  if (rebound?.on) {
    return (
      <>
        <p className="m-0 text-xs text-muted-foreground tabular-nums">{reboundText(rebound)}</p>
        <p className="m-0 text-sm">반등 신호가 켜져, 오늘은 리포트 후보 대신 아래 섹터 ETF를 평소 절반 규모로 봅니다.</p>
        <EtfTable phase={phase} />
      </>
    );
  }
  if (phase.candidates.length === 0) {
    const wait = phase.phase === "하락·공포" && phase.age <= phase.fearWaitSessions;
    return <p className="m-0 text-sm">{wait ? `하락·공포 국면 ${phase.age}일째로, ${phase.fearWaitSessions}일째까지는 신규 매수 조건이 없습니다.` : "조건을 채운 ETF가 없습니다."}</p>;
  }
  return <EtfTable phase={phase} />;
}

function EtfTable({ phase }: { phase: MarketPhase }) {
  if (phase.candidates.length === 0) return <p className="m-0 text-sm">조건을 채운 ETF가 없습니다.</p>;
  return (
    <Table>
      <THead><Tr><Th>ETF</Th><Th className="text-right">기준가</Th><Th className="text-right">손절</Th><Th className="text-right">1차 · 2차 익절</Th></Tr></THead>
      <TBody>
        {phase.candidates.map((item) => (
          <Tr key={item.ticker}>
            <Td><strong>{item.ticker}</strong> <small className="text-muted-foreground">{item.name} · {item.setup}</small></Td>
            <Td className="text-right tabular-nums">{price(item.reference)}</Td>
            <Td className="text-right tabular-nums text-destructive">{price(item.stop)}</Td>
            <Td className="text-right tabular-nums text-success">{price(item.target1)} · {phase.exits === "trail" ? "추적" : price(item.target2)}</Td>
          </Tr>
        ))}
      </TBody>
    </Table>
  );
}

/** The trading page's card: today's phase, how long it has lasted, its size and exit rules and its buy list. */
export default function PhaseCard({ report }: { report: MarketReportBundle }) {
  const phase = report.marketPhase;
  if (!phase) return null;
  const rules = PHASE_RULES[phase.phase];
  const pending = phase.rawPhase !== phase.phase;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Layers className="size-4 text-primary" />스윙 4국면</CardTitle>
        <CardDescription>
          미국장 {koreanDate(phase.marketDate)} 종가까지로 정한 국면을 매매일 {koreanDate(report.tradeDate ?? "")}에 적용합니다.
          국면은 같은 판정이 {phase.confirmSessions}거래일 이어질 때 바뀝니다. <Link href="/trading/swing">스윙 모의 계좌</Link>가 이 규칙으로 매매합니다.
        </CardDescription>
      </CardHeader>
      <dl className="grid gap-3 sm:grid-cols-3">
        <div>
          <dt className="text-xs text-muted-foreground">오늘 국면</dt>
          <dd className="m-0 flex items-center gap-2 text-base font-semibold"><PhaseBadge phase={phase.phase} />{phase.age}거래일째</dd>
          {pending && <dd className="m-0 text-xs text-muted-foreground">당일 판정은 '{phase.rawPhase}' (이어지면 국면 전환)</dd>}
        </div>
        <div><dt className="text-xs text-muted-foreground">진입 규모</dt><dd className="m-0 text-base font-semibold">{sizeText(phase)}</dd></div>
        <div><dt className="text-xs text-muted-foreground">매도 규칙</dt><dd className="m-0 text-sm">{rules.exit}</dd></div>
      </dl>
      <div className="mt-3 grid gap-2">
        <Inputs phase={phase} />
        <p className="m-0 text-sm"><strong>고르는 기준</strong> · {rules.pick}</p>
        {phase.warning !== undefined && <p className="m-0 text-xs text-muted-foreground">{WARNING_RULE}.</p>}
        <Picks phase={phase} />
      </div>
    </Card>
  );
}

/** One line for the market report: the phase and what defines it. */
export function PhaseLine({ report }: { report: MarketReportBundle }) {
  const phase = report.marketPhase;
  if (!phase) return null;
  return (
    <div className="grid gap-1 rounded-md border border-border p-3">
      <p className="m-0 flex flex-wrap items-center gap-2 text-sm">
        <strong>스윙 4국면</strong><PhaseBadge phase={phase.phase} /><span>{phase.age}거래일째 · {sizeText(phase)}</span>
        <Link href={`/trading/${report.displayDate}`}>매매 리포트에서 보기</Link>
      </p>
      <p className="m-0 text-xs text-muted-foreground">{PHASE_RULES[phase.phase].when}.</p>
      <Inputs phase={phase} />
    </div>
  );
}

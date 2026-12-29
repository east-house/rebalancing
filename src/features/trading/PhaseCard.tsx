import { Gauge } from "lucide-react";

import type { MarketPhase, MarketReportBundle, PhaseName, PhaseRebound, PhaseWarning } from "../../api/marketReports";
import { Link } from "../../app/navigation";
import { Card, CardDescription, CardHeader, CardTitle } from "../../components/ui/card";
import { Badge } from "../../components/ui/feedback";
import { koreanDate, pct } from "../market-report/reportFormat";
import { SLOTS } from "../swing-account/followPlan";
import type { SwingPlan } from "../swing-account/swingPlan";

/** What each phase means and how the swing account trades it (market_report_pipeline/market_phase.py). */
export const PHASE_RULES: Record<PhaseName, { when: string; pick: string; exit: string }> = {
  "추세 상승": {
    when: "S&P 500이 50일·200일선 위, 52주 고점 대비 −5% 이내이고 50일선보다 2.8% 넘게 위",
    pick: "섹터·테마 ETF 19개 중 50일선 위에서 60일 수익률이 가장 높은 3개",
    exit: "1차 익절(+2 ATR)에서 절반, 나머지는 최고 종가 −4 ATR 추적 매도만 (2차 목표 없음)",
  },
  "보합": {
    when: "상승 추세도 하락 추세도 아닌 날",
    pick: "섹터·테마 ETF 19개 중 200일선 위에서 5일 하락폭이 가장 큰 3개",
    exit: "1차 익절(+2 ATR)에서 절반, 나머지는 2차(+4 ATR)·MDD 중 가까운 쪽이나 최고 종가 −3 ATR",
  },
  "하락·완만": {
    when: "S&P 500이 50일·200일선 아래이거나 52주 고점 대비 −10% 이하, VIX 25 미만",
    pick: "매매 리포트 우선 후보(실적 발표가 없고 손절이 가까운 돌파·눌림·추세 종목) 중 이미 강한 종목을 뺀 것",
    exit: "1차 익절(+2 ATR)에서 절반, 나머지는 2차(+4 ATR)·MDD 중 가까운 쪽이나 최고 종가 −3 ATR",
  },
  "하락·공포": {
    when: "하락 추세 조건에 VIX 25 이상",
    pick: "국면 3일째까지는 신규 매수 없음, 4일째부터 베타가 크고 고점 대비 깊게 빠진 ETF 3개",
    exit: "1차 익절(+2 ATR)에서 절반, 나머지는 2차(+4 ATR)·MDD 중 가까운 쪽이나 최고 종가 −3 ATR",
  },
};

const PHASE_BADGE: Record<PhaseName, "buy" | "primary" | "warning" | "sell"> = {
  "추세 상승": "buy", "보합": "primary", "하락·완만": "warning", "하락·공포": "sell",
};

export function PhaseBadge({ phase }: { phase: PhaseName }) {
  return <Badge variant={PHASE_BADGE[phase]}>{phase}</Badge>;
}

function sizeText(phase: MarketPhase): string {
  return phase.sizeMultiplier === null ? "시장 상태별 진입 규모" : `평소의 ×${phase.sizeMultiplier}`;
}

function Inputs({ phase }: { phase: MarketPhase }) {
  const { gap50, gap200, drawdown, vix } = phase.inputs;
  return (
    <p className="m-0 text-xs text-muted-foreground tabular-nums">
      S&P 500 50일선 대비 {pct(gap50)} · 200일선 대비 {pct(gap200)} · 52주 고점 대비 {pct(drawdown)} · VIX {vix.toFixed(1)}
    </p>
  );
}

export function reboundText(rebound: PhaseRebound): string {
  const breadth = rebound.breadth === null ? "—" : `${(rebound.breadth * 100).toFixed(0)}%`;
  const change = rebound.breadthChange === null ? "—" : `${rebound.breadthChange >= 0 ? "+" : "−"}${Math.abs(rebound.breadthChange * 100).toFixed(0)}%p`;
  const dollar = rebound.dollarBelowAvg === null ? "확인 불가" : rebound.dollarBelowAvg ? "20일 평균 아래" : "20일 평균 위";
  return `반등 신호 ${rebound.on ? "켜짐" : "꺼짐"} · 20일선 위 종목 ${breadth} (10거래일 변화 ${change}) · 달러(UUP) ${dollar}`;
}

/** The R3 warning rule in one sentence. */
export const WARNING_RULE =
  "경고일: 시장이 조용한 날(VIX나 SPY 20일 변동성이 1년 중 하위 20%, 또는 SPY가 1년 고점 2% 이내이고 VIX 16 미만)에 소형주 약세(러셀2000이 S&P 500보다 20거래일 1.52% 이상 뒤처짐)·금 상승(금 선물 20거래일 +3.17% 초과)·오래된 평온(VIX 20 이상 이후 44거래일 초과) 중 2개 이상이면, 하락·공포를 뺀 국면은 국면 후보 대신 금(GLD)·달러(UUP)·유틸리티(XLU) ETF를 국면 규모로 삽니다";

export const REBOUND_RULE =
  "반등 신호(하락·완만에서만): 20일선 위 종목 비율이 10거래일 전보다 20%p 이상 늘거나 달러(UUP)가 20일 평균 아래이면, 리포트 후보 대신 섹터 ETF 11개 중 50일선 위에서 60일 수익률이 가장 높은 3개를 삽니다";

export function warningText(warning: PhaseWarning): string {
  const change = (value: number | null) => (value === null ? "—" : pct(value));
  const signs = [warning.signs.smallCap && "소형주 약세", warning.signs.gold && "금 상승", warning.signs.calm && "오래된 평온"].filter(Boolean);
  return `경고 ${warning.on ? "켜짐" : "꺼짐"} · 조용한 날 ${warning.quiet ? `예(${warning.quietBy.join(", ")})` : "아니오"} · 신호 ${signs.length}개${signs.length ? `(${signs.join(", ")})` : ""} · 러셀2000÷S&P 500 20일 ${change(warning.smallCapChange)} · 금 20일 ${change(warning.goldChange)} · VIX 20 이상 이후 ${warning.calmSessions}거래일`;
}

const multiple = (value: number) => `×${Number(value.toFixed(2))}`;

/** ① 현재 환경: the phase the account trades on, the size it buys at and how it sells. */
export default function EnvironmentCard({ report, plan, boost }: { report: MarketReportBundle; plan: SwingPlan; boost: number }) {
  const phase = report.marketPhase;
  const size = (plan.sizeMultiplier ?? 1) * boost;
  const sizeSource = phase?.sizeMultiplier != null ? `${phase.phase} 국면 규모 ${multiple(phase.sizeMultiplier)}` : `시장 상태 '${String(report.summary.state?.state ?? "—")}'의 진입 규모 ${multiple(plan.sizeMultiplier ?? 1)}`;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Gauge className="size-4 text-primary" />① 현재 환경</CardTitle>
        <CardDescription>미국장 {koreanDate(report.marketDate)} 종가까지로 정한 국면을 매매일 {koreanDate(report.tradeDate ?? "")}에 적용합니다.</CardDescription>
      </CardHeader>
      {!phase
        ? <p className="m-0 text-sm">이 리포트에는 4국면 판정이 없습니다. 이날 계좌는 매매 리포트 우선 후보를 시장 상태별 진입 규모로 샀습니다.</p>
        : <>
          <dl className="facts sm:grid-cols-3">
            <div className="fact">
              <dt className="text-xs text-muted-foreground">국면</dt>
              <dd className="m-0 flex items-center gap-2 text-base font-semibold"><PhaseBadge phase={phase.phase} />{phase.age}거래일째</dd>
              {phase.rawPhase !== phase.phase && <dd className="m-0 text-xs text-muted-foreground">당일 판정은 '{phase.rawPhase}' ({phase.confirmSessions}거래일 이어지면 국면 전환)</dd>}
            </div>
            <div className="fact">
              <dt className="text-xs text-muted-foreground">종목당 매수 금액</dt>
              <dd className="m-0 text-base font-semibold">초기 자금의 1/{SLOTS} × {Number(size.toFixed(2))}</dd>
              <dd className="m-0 text-xs text-muted-foreground">{sizeSource}{boost > 1 ? ` · 계좌 비중 확대 ×${boost}` : ""}</dd>
            </div>
            <div className="fact"><dt className="text-xs text-muted-foreground">파는 방식</dt><dd className="m-0 text-sm">{PHASE_RULES[phase.phase].exit}</dd></div>
          </dl>
          <div className="mt-5 grid gap-1">
            <p className="m-0 text-sm">{PHASE_RULES[phase.phase].when} → <strong>{phase.phase}</strong></p>
            <Inputs phase={phase} />
            {phase.warning && <p className="m-0 text-xs text-muted-foreground tabular-nums">{warningText(phase.warning)}</p>}
            {phase.phase === "하락·완만" && phase.rebound && <p className="m-0 text-xs text-muted-foreground tabular-nums">{reboundText(phase.rebound)}</p>}
          </div>
        </>}
    </Card>
  );
}

/** One line for the market report: the phase and what defines it. */
export function PhaseLine({ report }: { report: MarketReportBundle }) {
  const phase = report.marketPhase;
  if (!phase) return null;
  return (
    <div className="grid gap-1 rounded-lg bg-muted p-4">
      <p className="m-0 flex flex-wrap items-center gap-2 text-sm">
        <strong>스윙 4국면</strong><PhaseBadge phase={phase.phase} /><span>{phase.age}거래일째 · {sizeText(phase)}</span>
        <Link href={`/trading/${report.displayDate}`}>매매 리포트에서 보기</Link>
      </p>
      <p className="m-0 text-xs text-muted-foreground">{PHASE_RULES[phase.phase].when}.</p>
      <Inputs phase={phase} />
    </div>
  );
}

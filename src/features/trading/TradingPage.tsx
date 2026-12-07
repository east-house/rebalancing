import { AlertTriangle, CalendarClock, Crosshair, Gauge, ListChecks } from "lucide-react";
import { Fragment, useState } from "react";

import type { CandleBar, MarketReportBundle, MarketReportIndexItem } from "../../api/marketReports";
import { Link } from "../../app/navigation";
import AppShell, { PageHeader } from "../../components/AppShell";
import { Card, CardDescription, CardHeader, CardTitle } from "../../components/ui/card";
import { Alert, Badge } from "../../components/ui/feedback";
import { Table, TBody, THead, Td, Th, Tr } from "../../components/ui/table";
import { koreanDate, pct } from "../market-report/reportFormat";
import { marketStructure } from "../market-report/outlookRules";
import MarketSidebar from "../market-report/MarketSidebar";
import NoNewSession from "../market-report/NoNewSession";
import { useMarketReportFor } from "../market-report/useLatestMarketReport";
import CandleChart from "./CandleChart";
import I1SignalCard, { useI1Reports } from "./I1SignalCard";
import { i1Marks } from "./i1Signal";
import {
  eventGate, eventRisks, FIRST_TARGET_SESSIONS, MAX_HOLD_SESSIONS, principles, priorityCandidates, qualityText, sizeGuide, stateChange, swingCandidates, type SwingCandidate,
} from "./tradingRules";

const SETUP_BADGE: Record<string, "buy" | "primary" | "warning" | "default"> = {
  "돌파": "buy", "눌림 매수": "buy", "추세 추종": "primary", "전환 관찰": "default", "추격 금지": "warning", "제외": "default",
};

function Environment({ report, archive }: { report: MarketReportBundle; archive: MarketReportIndexItem[] }) {
  const state = String(report.summary.state.state ?? "");
  const risk = String(report.summary.state.risk_level ?? "");
  const size = sizeGuide(state, risk);
  const change = stateChange(report, archive);
  const lines = principles(report, marketStructure(report).split);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Gauge className="size-4 text-primary" />오늘의 매매 환경</CardTitle>
        <CardDescription>미국장 {koreanDate(report.marketDate)} 종가 기준 시장 상태를 매매일 {koreanDate(report.tradeDate ?? "")} 대응 조건으로 바꾼 것입니다.</CardDescription>
      </CardHeader>
      <dl className="grid gap-3 sm:grid-cols-3">
        <div><dt className="text-xs text-muted-foreground">지수 국면 · 위험</dt><dd className="m-0 text-base font-semibold">{state || "자료 없음"} · 위험 {risk || "—"}</dd></div>
        <div>
          <dt className="text-xs text-muted-foreground">신규 진입 규모</dt>
          <dd className="m-0 text-base font-semibold">
            {size.multiplier === null ? "판정 불가" : `평소의 ×${size.multiplier} (${size.stance})`}
            {size.reducedForRisk && <small className="block text-xs font-normal text-muted-foreground">위험 수준 '높음'으로 기본 ×{size.base}에서 한 단계 낮춤</small>}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">국면 변화</dt>
          <dd className="m-0 text-base font-semibold">
            {change.previous1d ? (change.changed1d ? `${change.previous1d} → ${change.current}` : "전일과 같음") : "비교 자료 없음"}
            {change.previous5d && <small className="block text-xs font-normal text-muted-foreground">5거래일 전: {change.previous5d}</small>}
            {change.fromArchive && change.previous1d && <small className="block text-xs font-normal text-muted-foreground">지난 리포트의 국면과 비교</small>}
          </dd>
        </div>
      </dl>
      <ul className="m-0 mt-4 grid list-none gap-2 p-0">
        {lines.map((line) => (
          <li key={line.scope} className="grid gap-1 sm:grid-cols-[72px_1fr]">
            <Badge variant="primary" className="justify-self-start">{line.scope}</Badge>
            <p className="m-0 text-sm leading-relaxed">{line.text}</p>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Events({ report }: { report: MarketReportBundle }) {
  const risks = eventRisks(report);
  const gate = eventGate(risks);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><CalendarClock className="size-4 text-primary" />매매일 이벤트 위험</CardTitle>
        <CardDescription>매매일({koreanDate(report.tradeDate ?? "")})에 예정된 공식 발표(미 동부시간)와 실적 발표입니다.</CardDescription>
      </CardHeader>
      {gate && <Alert variant="warning" className="mb-3"><AlertTriangle />{gate}</Alert>}
      {risks.length === 0
        ? <p className="m-0 text-sm text-muted-foreground">매매일에 수집된 주요 발표·실적 일정이 없습니다. 전체 일정은 <Link href="/calendar">경제 일정</Link>에서 봅니다.</p>
        : (
          <Table minWidth={520}>
            <THead><Tr><Th>구분</Th><Th>시각</Th><Th>내용</Th></Tr></THead>
            <TBody>
              {risks.map((risk) => (
                <Tr key={`${risk.kind}-${risk.symbol ?? risk.label}`}><Td>{risk.kind}</Td><Td>{risk.time ?? "—"}</Td><Td className="whitespace-normal">{risk.label}{risk.symbol ? ` (${risk.symbol})` : ""}</Td></Tr>
              ))}
            </TBody>
          </Table>
        )}
    </Card>
  );
}

function Changes({ report }: { report: MarketReportBundle }) {
  const context = report.tradingContext;
  if (!context) return null;
  const shifts = [...context.sectorShifts.map((item) => ({ ...item, kind: "섹터" })), ...context.themeShifts.map((item) => ({ ...item, kind: "테마" }))];
  if (!shifts.length && !context.themeMoves.length) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><ListChecks className="size-4 text-primary" />전일 대비 달라진 것</CardTitle>
        <CardDescription>하루에 순위가 2계단 이상 바뀐 섹터·테마와, 시장과 크게 다르게 움직인 테마입니다.</CardDescription>
      </CardHeader>
      <ul className="m-0 grid list-none gap-1.5 p-0 text-sm">
        {shifts.map((item) => (
          <li key={`${item.kind}-${item.name}`}>{item.kind} <strong>{item.name}</strong> {item.rank}위 ({item.change1d > 0 ? `${item.change1d}계단 상승` : `${-item.change1d}계단 하락`})</li>
        ))}
        {context.themeMoves.map((move) => (
          <li key={`move-${move.theme}`}>
            테마 <strong>{move.theme}</strong> {move.window} {pct(move.return)} · {move.cause === "원인 미확인"
              ? <Badge variant="warning">원인 미확인</Badge>
              : move.url && /^https?:\/\//.test(move.url) ? <a href={move.url} target="_blank" rel="noopener noreferrer">{move.headline}</a> : move.cause}
          </li>
        ))}
      </ul>
    </Card>
  );
}

const price = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function EntryCell({ item }: { item: SwingCandidate }) {
  const plan = item.plan;
  return (
    <Td className="whitespace-normal">
      {item.entry}
      {plan && <small className="block text-xs text-muted-foreground tabular-nums">참고 {price(plan.entry)} ({plan.entryBasis}{plan.entryBasis === "20일선" ? ` · 종가 ${price(plan.close)}` : ""})</small>}
    </Td>
  );
}

function StopCell({ item }: { item: SwingCandidate }) {
  const plan = item.plan;
  return (
    <Td className="whitespace-normal">
      {item.stop}
      {plan?.stop != null && <small className="block text-xs tabular-nums">{price(plan.stop)} ({plan.stopBasis}, {pct(plan.stopPct)})</small>}
      {plan?.atrStop != null && <small className="block text-xs text-muted-foreground tabular-nums">ATR 2배 {price(plan.atrStop)} ({pct(plan.atrStopPct)})</small>}
    </Td>
  );
}

function TargetCell({ item }: { item: SwingCandidate }) {
  const targets = item.plan?.targets ?? [];
  const mdd = item.mddTarget;
  if (!targets.length && !mdd) return <Td>—</Td>;
  return (
    <Td className="whitespace-normal tabular-nums">
      {targets.map((target, index) => (
        <small key={target.atr} className={`block text-xs ${index ? "text-muted-foreground" : ""}`}>
          {index + 1}차 {price(target.price)} ({pct(target.pct)}, ATR {target.atr}배)
        </small>
      ))}
      {mdd && <small className="block text-xs">MDD {price(mdd.price)} ({pct(mdd.pct)}, 60일 낙폭만큼)</small>}
    </Td>
  );
}

const COLUMNS = 10;

const targetLines = (item: SwingCandidate) => [
  ...(item.plan?.targets ?? []).map((target, index) => ({ price: target.price, label: `${index + 1}차 익절` })),
  ...(item.mddTarget ? [{ price: item.mddTarget.price, label: "MDD 익절" }] : []),
];

function ChartRow({ item, bars }: { item: SwingCandidate; bars: CandleBar[] | undefined }) {
  return (
    <Tr>
      <Td colSpan={COLUMNS} className="whitespace-normal bg-muted/30">
        {bars?.length
          ? <CandleChart ticker={item.ticker} bars={bars} stop={item.plan?.stop ?? null} stopLabel={item.plan?.stopBasis ?? null} targets={targetLines(item)} />
          : <p className="m-0 text-sm text-muted-foreground">이 리포트에는 {item.ticker}의 캔들 자료가 없습니다.</p>}
        <Link href={`/stocks/${encodeURIComponent(item.ticker)}`} className="mt-1 inline-block text-xs">{item.ticker} 종목 화면으로 이동</Link>
      </Td>
    </Tr>
  );
}

type RowProps = { item: SwingCandidate; i1?: string; isPriority: boolean; open: boolean; onToggle: () => void };

function CandidateRow({ item, i1, isPriority, open, onToggle }: RowProps) {
  return (
    <Tr className={isPriority ? "bg-primary-soft/50" : undefined}>
      <Td>
        {item.kind}
        {isPriority && <Badge variant="buy" className="mt-1 block w-fit">우선 후보</Badge>}
      </Td>
      <Td className="whitespace-normal">
        <button type="button" id={`candidate-${item.key}`} onClick={onToggle} aria-expanded={open}
          className="cursor-pointer border-0 bg-transparent p-0 text-left font-semibold text-primary underline-offset-2 hover:underline">
          {item.ticker} <span aria-hidden="true">{open ? "▾" : "▸"}</span>
        </button>
        <small className="block text-xs text-muted-foreground">{item.name}</small>
        {i1 && <Badge variant="primary" className="mr-1 mt-1">{i1}</Badge>}
        {item.warnings.map((warning) => <Badge key={warning} variant="warning" className="mr-1 mt-1">{warning}</Badge>)}
      </Td>
      <Td className="whitespace-normal">{item.group} <small className="text-muted-foreground">({item.groupRank}위)</small></Td>
      <Td>{item.phase || "—"}</Td>
      <Td><Badge variant={SETUP_BADGE[item.setup]}>{item.setup}</Badge></Td>
      <EntryCell item={item} />
      <StopCell item={item} />
      <TargetCell item={item} />
      <Td className="tabular-nums">{pct(item.return20d)}</Td>
      <Td className="tabular-nums">{item.close === null ? "—" : price(item.close)}</Td>
    </Tr>
  );
}

function Candidates({ report, i1 }: { report: MarketReportBundle; i1: Map<string, string> }) {
  const [openKey, setOpenKey] = useState<string | null>(null);
  const rows = swingCandidates(report);
  const priority = new Set(priorityCandidates(rows).map((item) => item.key));
  const toggle = (key: string) => setOpenKey((current) => (current === key ? null : key));
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Crosshair className="size-4 text-primary" />스윙 후보 (종목 · ETF)</CardTitle>
        <CardDescription>
          상위 3개 섹터·테마의 대장주와 섹터·테마 대표 ETF를 차트 단계에 따라 셋업으로 분류했습니다. 현재가는 미국장 {koreanDate(report.marketDate)} 종가이며, 손절은 차트 기준(돌파 전 고점·50일선·20일 저점)을 먼저 보고 ATR 2배 손절을 함께 봅니다.
          {" "}익절 예상은 진입 참고가에서 ATR 2배(1차, 손익비 1:1 · 일부 매도)와 4배(2차, 2:1)이며, MDD 익절은 최근 60거래일의 최대 낙폭만큼 오른 가격(그 종목의 평소 흔들림 크기)입니다. 1차 뒤 남은 물량은 최고 종가에서 ATR 3배 아래로 마감하면 정리합니다.
          {" "}<strong>보유 기한</strong>: 진입 후 {FIRST_TARGET_SESSIONS}거래일 안에 1차 익절에 닿지 않으면 정리하고, 어떤 경우에도 {MAX_HOLD_SESSIONS}거래일을 넘겨 보유하지 않습니다.
          {" "}<strong>우선 후보</strong>는 돌파·눌림 매수·추세 추종 중 손절이 가깝고 매매일 실적 발표가 없는 최대 5종목입니다. 티커를 누르면 캔들 차트가 열립니다. 규모는 위의 신규 진입 규모를 따릅니다.
        </CardDescription>
      </CardHeader>
      <Table minWidth={1100}>
        <THead><Tr><Th>구분</Th><Th>티커</Th><Th>그룹</Th><Th>차트 단계</Th><Th>셋업</Th><Th>진입 조건</Th><Th>손절 기준</Th><Th>익절 예상</Th><Th>20일</Th><Th>현재가</Th></Tr></THead>
        <TBody>
          {rows.map((item) => (
            <Fragment key={item.key}>
              <CandidateRow item={item} i1={i1.get(item.ticker)} isPriority={priority.has(item.key)} open={openKey === item.key} onToggle={() => toggle(item.key)} />
              {openKey === item.key && <ChartRow item={item} bars={report.tradeCandles?.[item.ticker]} />}
            </Fragment>
          ))}
          {rows.length === 0 && <Tr><Td colSpan={COLUMNS} className="text-muted-foreground">조건을 충족한 후보가 없습니다.</Td></Tr>}
        </TBody>
      </Table>
    </Card>
  );
}

function Quality({ report }: { report: MarketReportBundle }) {
  const flags = report.tradingContext?.qualityFlags ?? [];
  if (!flags.length) return null;
  return (
    <Card>
      <CardHeader><CardTitle className="flex items-center gap-2"><AlertTriangle className="size-4 text-warn" />데이터 확인 사항</CardTitle></CardHeader>
      <ul className="m-0 grid gap-1 pl-5 text-sm">{flags.map((flag) => <li key={flag.code}>{qualityText(flag)}</li>)}</ul>
    </Card>
  );
}

/** ② 매매 리포트: the market report's state turned into trading conditions for the trade date. */
export default function TradingPage({ now, date }: { now?: Date; date?: string }) {
  const { report, error, loading, available } = useMarketReportFor(now, date);
  const i1 = useI1Reports(date);
  // Same report list as the market report's archive; each day opens /trading/<date>.
  const archive = available.map((item) => ({
    href: `/trading/${item.displayDate}`, label: koreanDate(item.displayDate), detail: `미국장 ${koreanDate(item.marketDate)}`,
    active: item.displayDate === report?.displayDate,
  }));
  return (
    <AppShell current="trading" footerNote="규칙 기반 매매 조건 · 매수·매도 추천이 아닙니다" sidebar={<MarketSidebar archive={archive} />}>
      <PageHeader eyebrow={report ? `${koreanDate(report.displayDate)} · 미국장 ${koreanDate(report.marketDate)} 종가 기준` : "매매 리포트"} title="매매 리포트"
        description={<>시장 리포트의 국면·일정·대장주를 매매일의 진입 규모, 일정 대응, 스윙 후보 조건으로 정리합니다. 시장 상태 자체는 <Link href="/market">시장 리포트</Link>에서 봅니다.</>} />
      {loading && !report && <p role="status" className="m-0 text-sm text-muted-foreground">매매 리포트를 불러오는 중입니다.</p>}
      {error && <Alert variant="destructive" role="alert">{error}</Alert>}
      {report && <>
        <NoNewSession report={report} reports={available} className="m-0 rounded-md border border-warn/20 bg-warn-soft px-3 py-2 text-sm text-foreground" />
        <Environment report={report} archive={available} />
        <Events report={report} />
        <Changes report={report} />
        <Candidates report={report} i1={i1Marks(i1.current)} />
        <I1SignalCard reports={i1} />
        <Quality report={report} />
        <p className="m-0 text-xs text-muted-foreground">{report.displayDate} 시장 리포트 기준 · 규칙에 따라 자동 작성된 조건이며 매수·매도 추천이 아닙니다. 실제 주문 전 가격·일정을 직접 확인하세요.</p>
      </>}
    </AppShell>
  );
}

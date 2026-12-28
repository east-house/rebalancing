import { ArrowRight, BookOpen, CalendarDays, Calculator, Newspaper, Scale, WalletCards } from "lucide-react";

import type { MarketReportRow } from "../../api/marketReports";
import { Link } from "../../app/navigation";
import { slugify } from "../../app/routes";
import AdSlot from "../../components/AdSlot";
import AppShell, { PageHeader } from "../../components/AppShell";
import { Card, CardDescription, CardHeader, CardTitle } from "../../components/ui/card";
import { Alert, Badge } from "../../components/ui/feedback";
import { FEATURED_GUIDES } from "../../content/featuredGuides";
import { fixed, plainPct, signedPct, toneClass } from "../../lib/format";
import { cn } from "../../lib/utils";
import { eventTimeText, rowNumber, rowText } from "../market-report/rowValues";
import { scheduledEvents } from "../market-report/summaryRules";
import { EmptyEvents } from "../market-report/EmptySchedule";
import MarketVerdicts from "../verdicts/MarketVerdicts";
import { useLongTermState } from "../verdicts/useLongTermState";
import { PageSkeleton } from "../../components/ui/skeleton";
import { useLatestMarketReport } from "../market-report/useLatestMarketReport";
import { reportChanges, type RankMove, type ReportChanges } from "./reportChanges";
import { standardTicker } from "../../lib/ticker";

const TOOLS = [
  { href: "/vr", label: "VR 적립식 계산기", text: "2주 사이클 V·밴드와 예약 주문표", icon: Scale },
  { href: "/portfolio-report", label: "매매법 모의투자", text: "C1 장기 모의계좌", icon: WalletCards },
  { href: "/tools/dca", label: "적립식 수익 계산기", text: "매월 투자 시 연도별 평가금", icon: Calculator },
  { href: "/tools/fx-return", label: "환율 반영 수익률", text: "주가 수익과 환차익 나눠 보기", icon: Calculator },
];

const KIND_LABEL: Record<RankMove["kind"], string> = { sector: "섹터", theme: "테마" };

function MoveList({ title, items, tone }: { title: string; items: RankMove[]; tone: "up" | "down" }) {
  if (!items.length) return null;
  return <div className="flex flex-col gap-1">
    <span className="text-xs text-muted-foreground">{title}</span>
    <ul className="m-0 flex list-none flex-col gap-1 p-0">
      {items.map((move) => <li key={`${move.kind}-${move.name}`} className="flex items-baseline justify-between gap-2 text-sm">
        <span className="min-w-0 truncate"><span className="text-xs text-muted-foreground">{KIND_LABEL[move.kind]}</span> {move.name}</span>
        <span className="shrink-0 tabular-nums"><b className={tone === "up" ? "text-up" : "text-down"}>{tone === "up" ? "▲" : "▼"}{Math.abs(move.change)}</b> <span className="text-xs text-muted-foreground">→ {move.rank}위</span></span>
      </li>)}
    </ul>
  </div>;
}

/** "What changed since the previous report" — state/risk from the previous index entry, ranks from the report rows. */
function ChangesCard({ changes }: { changes: ReportChanges | null }) {
  if (!changes) return null;
  const transition = (label: string, value: { before: string; after: string } | null) => value && <li className="flex flex-wrap items-baseline justify-between gap-x-2 text-sm">
    <span className="text-xs text-muted-foreground">{label}</span>
    {value.before === value.after ? <span><strong>{value.after}</strong> <span className="text-xs text-muted-foreground">유지</span></span>
      : <span><span className="text-muted-foreground line-through decoration-1">{value.before}</span> → <strong>{value.after}</strong></span>}
  </li>;
  const quiet = !changes.state && !changes.newLeaders.length && !changes.risers.length && !changes.fallers.length;
  return <Card className="flex flex-col gap-3">
    <CardHeader className="mb-0"><CardTitle>직전 리포트 대비</CardTitle>
      <CardDescription>{changes.previousDate ? `${changes.previousDate} 리포트와 비교 · ` : ""}순위 변화는 직전 거래일 기준</CardDescription></CardHeader>
    {(changes.state || changes.risk) && <ul className="m-0 flex list-none flex-col gap-1.5 p-0">{transition("시장 국면", changes.state)}{transition("위험 수준", changes.risk)}</ul>}
    {changes.newLeaders.length > 0 && <p className="m-0 rounded-md bg-primary-soft px-3 py-2 text-sm">새 1위: {changes.newLeaders.map((move) => `${KIND_LABEL[move.kind]} ${move.name}`).join(", ")}</p>}
    <MoveList title="순위 상승" items={changes.risers} tone="up" />
    <MoveList title="순위 하락" items={changes.fallers} tone="down" />
    {quiet && <p className="m-0 text-sm text-muted-foreground">직전과 비교할 변화 자료가 없습니다.</p>}
  </Card>;
}

/** The five highest-scoring leaders, one row per stock (a stock can lead a sector and a theme). */
export function topLeaders(rows: MarketReportRow[], count = 5): MarketReportRow[] {
  const seen = new Set<string>();
  return [...rows].sort((a, b) => (rowNumber(b, "leader_score") ?? 0) - (rowNumber(a, "leader_score") ?? 0))
    .filter((row) => {
      const ticker = rowText(row, "ticker", "");
      if (seen.has(ticker)) return false;
      seen.add(ticker);
      return true;
    }).slice(0, count);
}

export default function HomePage({ now }: { now?: Date }) {
  const { report, previous, error, loading } = useLatestMarketReport(now);
  const longTerm = useLongTermState(Boolean(report));
  const state = report?.summary.state;
  const news = (report?.newsClusters?.length ? report.newsClusters : report?.news ?? []).slice(0, 3);
  const events = report ? scheduledEvents(report).slice(0, 4) : [];
  const risk = state ? rowText(state, "risk_level") : "";
  const changes = report ? reportChanges(report, previous) : null;
  const leaders = report ? topLeaders(report.leaders) : [];

  return (
    <AppShell current="home" footerNote="미국 주식 시장 정보와 투자 계산 도구">
      <PageHeader
        eyebrow={report ? `${report.displayDate} 리포트 · 미국장 ${report.marketDate} 종가 기준` : "오늘의 미국 시장"}
        title="오늘의 미국 시장"
        description="최근 미국장에서 무엇이 달라졌는지, 어느 섹터·테마가 강한지 먼저 보고 세부 리포트로 들어가세요."
        actions={<Link href="/market" className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground no-underline hover:bg-primary-hover">전체 리포트 <ArrowRight className="size-4" /></Link>}
      />
      {loading && !report && <PageSkeleton label="최신 시장 리포트를 불러오는 중입니다." blocks={["h-80 lg:h-64", "h-96 lg:h-52", "h-80 lg:h-52", "h-72"]} />}
      {error && <Alert variant="destructive" role="alert">{error}</Alert>}

      {report && state && <>
        <section aria-labelledby="home-conclusion" className="grid grid-cols-1 gap-4 md:gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <div className="flex flex-col gap-4 rounded-xl border border-primary bg-primary p-5 text-primary-foreground md:p-6">
            <h2 id="home-conclusion" className="m-0 text-xs font-semibold opacity-80">시황 요약</h2>
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <strong className="text-2xl leading-tight font-bold md:text-3xl">{rowText(state, "state")}</strong>
              <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-semibold", risk === "높음" ? "bg-white text-destructive" : "bg-white/20")}>위험 {risk}</span>
            </div>
            <p className="m-0 text-sm leading-6 opacity-90">{rowText(state, "interpretation", "")}</p>
            <dl className="m-0 grid grid-cols-2 gap-3 border-t border-white/25 pt-3 text-sm sm:grid-cols-4">
              <div className="flex flex-col gap-0.5"><dt className="text-xs opacity-80">S&amp;P 500 52주 고점 대비</dt><dd className="m-0 font-bold tabular-nums">{signedPct(rowNumber(state, "sp500_drawdown_52w"))}</dd></div>
              <div className="flex flex-col gap-0.5"><dt className="text-xs opacity-80">S&amp;P 500 전일 대비</dt><dd className="m-0 font-bold tabular-nums">{signedPct(rowNumber(state, "sp500_return_1d"))}</dd></div>
              <div className="flex flex-col gap-0.5"><dt className="text-xs opacity-80">VIX</dt><dd className="m-0 font-bold tabular-nums">{fixed(rowNumber(state, "vix"), 1)}</dd></div>
              <div className="flex flex-col gap-0.5"><dt className="text-xs opacity-80">50일선 위 종목 비율</dt><dd className="m-0 font-bold tabular-nums">{plainPct(rowNumber(state, "breadth_above_ma50"))}</dd></div>
            </dl>
          </div>
          <ChangesCard changes={changes} />
        </section>

        <MarketVerdicts report={report} longTerm={longTerm.value} loading={longTerm.loading} />

        <Card>
          <CardHeader><CardTitle>주요 지수</CardTitle><CardDescription>미국장 {report.marketDate} 종가 · 1일·20일 수익률과 추세 국면</CardDescription></CardHeader>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-5">
            {report.indices.map((row) => {
              const ticker = standardTicker(rowText(row, "ticker", ""));
              return <Link key={ticker} href={`/stocks/${encodeURIComponent(ticker)}`} className="flex min-w-0 flex-col gap-1 rounded-md bg-muted px-3 py-2 text-foreground no-underline hover:bg-primary-soft">
                <span className="truncate text-xs text-muted-foreground">{rowText(row, "name")}</span>
                <strong className="text-base tabular-nums">{fixed(rowNumber(row, "close"))}</strong>
                <span className="text-xs tabular-nums"><b className={toneClass(rowNumber(row, "return_1d"))}>{signedPct(rowNumber(row, "return_1d"))}</b> · <span className={toneClass(rowNumber(row, "return_20d"))}>{signedPct(rowNumber(row, "return_20d"))}</span></span>
                <span className="text-xs text-muted-foreground">{rowText(row, "chart_phase")}</span>
              </Link>;
            })}
          </div>
        </Card>

        <div className="grid grid-cols-1 gap-4 md:gap-6 lg:grid-cols-2">
          {([["sector", "섹터 상대강도", report.sectors, "sector_display", "sector_score"], ["theme", "테마 상대강도", report.themes, "theme", "theme_score"]] as const).map(([kind, title, rows, nameKey, scoreKey]) => (
            <Card key={kind}>
              <CardHeader><CardTitle>{title} 상위 3</CardTitle><CardDescription>상대강도(RS) 점수: S&amp;P 500 대비 수익률과 50일선 위 종목 비율 기준</CardDescription></CardHeader>
              <ol className="m-0 flex list-none flex-col gap-2 p-0">
                {rows.slice(0, 3).map((row, i) => {
                  const name = rowText(row, nameKey);
                  return <li key={name}><Link href={`/${kind === "sector" ? "sectors" : "themes"}/${encodeURIComponent(slugify(name))}`} className="flex items-center gap-3 rounded-md border px-3 py-2 text-foreground no-underline hover:border-primary">
                    <span className="grid size-6 shrink-0 place-items-center rounded-full bg-primary-soft text-xs font-bold text-primary">{i + 1}</span>
                    <span className="flex min-w-0 flex-1 flex-col"><strong className="truncate text-sm">{name}</strong><small className="truncate text-xs text-muted-foreground">대장주 {rowText(row, "leader")} · {rowText(row, "leadership_quality")}</small></span>
                    <strong className="text-sm tabular-nums">{fixed(rowNumber(row, scoreKey), 1)}</strong>
                  </Link></li>;
                })}
              </ol>
            </Card>
          ))}
        </div>

        <AdSlot />

        <Card>
          <CardHeader><CardTitle>오늘의 대장주</CardTitle><CardDescription>섹터·테마별 대장주 중 모멘텀 점수 상위 5종목 · 매수 추천이 아닙니다</CardDescription></CardHeader>
          <div className="flex flex-wrap gap-2">
            {leaders.map((row) => {
              const ticker = standardTicker(rowText(row, "ticker", ""));
              return <Link key={`${ticker}-${rowText(row, "group")}`} href={`/stocks/${encodeURIComponent(ticker)}`} className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm text-foreground no-underline hover:border-primary">
                <strong className="shrink-0">{ticker}</strong><span className="min-w-0 text-xs text-muted-foreground [overflow-wrap:break-word]">{rowText(row, "group_display")}</span><Badge className="shrink-0">{rowText(row, "chart_phase")}</Badge>
              </Link>;
            })}
          </div>
        </Card>

        <div className="grid grid-cols-1 gap-4 md:gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <Card>
            <CardHeader><CardTitle className="flex items-center gap-2"><Newspaper className="size-4 text-primary" />주요 뉴스와 시장 반응</CardTitle></CardHeader>
            <ul className="m-0 flex list-none flex-col gap-3 p-0">
              {news.map((row) => <li key={rowText(row, "url")} className="flex flex-col gap-1 border-b pb-3 last:border-0 last:pb-0">
                <a href={rowText(row, "url", "#")} target="_blank" rel="noreferrer" className="text-sm font-semibold text-foreground no-underline hover:text-primary">{rowText(row, "headline", rowText(row, "title"))}</a>
                <span className="text-xs text-muted-foreground">{rowText(row, "price_confirmation", rowText(row, "interpretation"))}</span>
              </li>)}
            </ul>
          </Card>
          <Card>
            <CardHeader><CardTitle className="flex items-center gap-2"><CalendarDays className="size-4 text-primary" />경제지표 발표 일정</CardTitle><CardDescription>미 동부시간 기준 · 리포트에 수집된 공식 일정</CardDescription></CardHeader>
            {events.length ? <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {events.map((row) => <li key={`${eventTimeText(row)}-${rowText(row, "event")}`} className="flex flex-col gap-0.5 text-sm"><span className="text-xs font-semibold text-primary tabular-nums">{eventTimeText(row)}</span><span>{rowText(row, "event")}</span></li>)}
            </ul> : <p className="m-0 text-sm text-muted-foreground"><EmptyEvents report={report} /></p>}
            <Link href="/calendar" className="mt-3 inline-flex items-center gap-1 text-sm font-semibold text-primary no-underline">일정 전체 보기 <ArrowRight className="size-4" /></Link>
          </Card>
        </div>
      </>}


      <section aria-labelledby="home-tools" className="flex flex-col gap-3">
        <h2 id="home-tools" className="m-0 text-md font-bold">투자 도구</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {TOOLS.map(({ href, label, text, icon: Icon }) => <Link key={href} href={href} className="flex items-start gap-3 rounded-lg border bg-card p-4 text-foreground no-underline hover:border-primary">
            <Icon className="mt-0.5 size-5 shrink-0 text-primary" /><span className="flex flex-col gap-0.5"><strong className="text-sm">{label}</strong><small className="text-xs text-muted-foreground">{text}</small></span>
          </Link>)}
        </div>
      </section>

      <section aria-labelledby="home-guides" className="flex flex-col gap-3">
        <h2 id="home-guides" className="m-0 flex items-center gap-2 text-md font-bold"><BookOpen className="size-4 text-primary" />투자 가이드</h2>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {FEATURED_GUIDES.map((guide) => <Link key={guide.slug} href={`/guide/${guide.slug}`} className="flex flex-col gap-1 rounded-lg border bg-card p-4 text-foreground no-underline hover:border-primary">
            <span className="text-xs font-semibold text-primary">{guide.category}</span><strong className="text-sm">{guide.title}</strong><small className="text-xs text-muted-foreground">{guide.description}</small>
          </Link>)}
        </div>
      </section>
    </AppShell>
  );
}

import { type SyntheticEvent, useEffect, useMemo, useState } from "react";
import { useReportRefresh } from "../../api/useReportRefresh";
import ReportPublicationStatus from "../../components/ReportPublicationStatus";
import {
  Activity,
  ArrowDown,
  ArrowUp,
  BarChart3,
  CalendarDays,
  CircleCheck,
  Clock3,
  ExternalLink,
  Maximize2,
  Minus,
  Newspaper,
  Sparkles,
  TrendingUp,
  X,
} from "lucide-react";

import {
  loadMarketReport,
  loadMarketReportIndex,
  reportsAvailableForKoreaDate,
  selectReportForKoreaDate,
  type MarketReportBundle,
  type MarketReportIndex,
  type MarketReportRow,
} from "../../api/marketReports";
import { Link } from "../../app/navigation";
import AppShell from "../../components/AppShell";
import { NO_LEADER_TERM } from "../../lib/marketTerms";
import ReportOutlook from "./ReportOutlook";
import { leadersByRank } from "./outlookRules";
import MarketSidebar from "./MarketSidebar";
import "./marketReportPage.css";
import { standardTicker } from "../../lib/ticker";

interface MarketReportPageProps {
  onOpenReport?: () => void;
  onOpenPortfolioReport?: () => void;
  now?: Date;
  /** Report date from the URL (/market/YYYY-MM-DD). Honoured only when that report is available under the existing rule. */
  initialDate?: string;
}

const CHART_PHASES = [
  { name: "하락 추세", description: "장기선 아래·단기선 약세" },
  { name: "추세 이탈", description: "상승 구조에서 50일선 아래로 이탈" },
  { name: "바닥 다지기", description: "장기선 아래에서 방향 탐색" },
  { name: "기술적 반등", description: "200일선 위로 복귀 시도" },
  { name: "추세 전환", description: "중·장기선이 회복되는 구간" },
  { name: "고점 돌파", description: "55일 고점 부근의 초기 돌파" },
  { name: "상승 추세", description: "20·50·200일선 정배열" },
  { name: "눌림목", description: "정배열 안에서 단기 조정" },
  { name: "과열", description: "이격도 과다 또는 RSI 75 이상" },
] as const;

function number(row: MarketReportRow | null | undefined, key: string): number | null {
  const value = row?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function text(row: MarketReportRow | null | undefined, key: string, fallback = "—"): string {
  const value = row?.[key];
  return typeof value === "string" && value ? value : fallback;
}

function transmissionConfirmation(row: MarketReportRow): string {
  const confirmation = text(row, "confirmation");
  if (confirmation !== "미확인") return confirmation;
  return text(row, "driver") === "위험선호 확산" ? "확산 안 됨" : "반응 미미";
}

/** Pipeline writes this when a group's top-scoring stock is not itself rising. */
const NO_LEADER = NO_LEADER_TERM;

function leaderSentence(leader: string): string {
  return leader === NO_LEADER ? "대장주 조건(20일 수익률 플러스, 하락 추세 아님)을 충족한 종목이 없습니다." : `대장주는 ${leader}입니다.`;
}

function pct(value: number | null, digits = 1): string {
  if (value === null) return "—";
  return `${value > 0 ? "+" : ""}${(value * 100).toFixed(digits)}%`;
}

function plainPct(value: number | null, digits = 1): string {
  return value === null ? "—" : `${(value * 100).toFixed(digits)}%`;
}

function fixed(value: number | null, digits = 2): string {
  return value === null ? "—" : value.toFixed(digits);
}

function DirectionalChange({
  value,
  unit = "",
  digits = 2,
  multiplier = 1,
}: {
  value: number | null;
  unit?: string;
  digits?: number;
  multiplier?: number;
}) {
  if (value === null) {
    return <span className="directional-change is-flat" aria-label="변화 자료 없음"><Minus size={13} />—</span>;
  }
  const displayed = value * multiplier;
  const direction = displayed > 0 ? "up" : displayed < 0 ? "down" : "flat";
  const label = direction === "up" ? "상승" : direction === "down" ? "하락" : "변화 없음";
  const Icon = direction === "up" ? ArrowUp : direction === "down" ? ArrowDown : Minus;
  return (
    <span className={`directional-change is-${direction}`} aria-label={`${label} ${Math.abs(displayed).toFixed(digits)}${unit}`}>
      <Icon size={13} />
      {Math.abs(displayed).toFixed(digits)}{unit}
    </span>
  );
}

function rankMovement(value: number | null): string {
  if (value === null) return "직전 순위 자료 없음";
  if (value === 0) return "직전 순위 유지";
  return `직전보다 ${Math.abs(value).toFixed(0)}계단 ${value > 0 ? "상승" : "하락"}`;
}

/** The report shows the strongest few; the news tab (/news) has the rest by topic. */
const REPORT_NEWS_LIMIT = 3;

function koreanDate(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}/.test(value)) return "—";
  const [year, month, day] = value.slice(0, 10).split("-");
  return `${year}.${month}.${day}`;
}

function useStaticDashboardFallback(
  event: SyntheticEvent<HTMLImageElement>,
  displayDate: string,
) {
  const image = event.currentTarget;
  const fallback = `/data/market-reports/${displayDate}.png`;
  if (image.dataset.fallback !== "true") {
    image.dataset.fallback = "true";
    image.src = fallback;
  } else {
    image.hidden = true;
  }
}

// Pixel size of the published dashboard PNG; reserves its box so the page does not jump when it loads.
const DASHBOARD_WIDTH = 2418;
const DASHBOARD_HEIGHT = 1618;

function phaseClass(phase: string): string {
  if (phase.includes("과열") || phase.includes("하락")) return "is-caution";
  if (phase.includes("돌파") || phase.includes("진행") || phase.includes("전환")) {
    return "is-positive";
  }
  return "";
}

function toneClass(tone: string): string {
  if (tone.includes("positive") || tone.includes("완화") || tone.includes("선호")) {
    return "is-positive";
  }
  if (tone.includes("caution") || tone.includes("둔화") || tone.includes("위험")) {
    return "is-caution";
  }
  return "";
}

function EmptyRow({ columns, children }: { columns: number; children: string }) {
  return (
    <tr>
      <td className="report-empty" colSpan={columns}>{children}</td>
    </tr>
  );
}

export default function MarketReportPage({
  onOpenReport,
  onOpenPortfolioReport,
  now,
  initialDate,
}: MarketReportPageProps) {
  const refresh = useReportRefresh();
  const currentTime = useMemo(() => now ?? new Date(), [now, refresh]);
  const [index, setIndex] = useState<MarketReportIndex | null>(null);
  const [selectedDate, setSelectedDate] = useState("");
  const [report, setReport] = useState<MarketReportBundle | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [dashboardExpanded, setDashboardExpanded] = useState(false);

  useEffect(() => {
    let active = true;
    loadMarketReportIndex()
      .then((value) => {
        if (!active) return;
        const initial = selectReportForKoreaDate(value.reports, currentTime);
        const requested = initialDate && reportsAvailableForKoreaDate(value.reports, currentTime).some((item) => item.displayDate === initialDate) ? initialDate : "";
        setIndex(value);
        setSelectedDate((previous) => previous && previous !== index?.latestDisplayDate ? previous : requested || initial?.displayDate || "");
        setError("");
      })
      .catch((reason: unknown) => {
        if (active) {
          setError(reason instanceof Error ? reason.message : "리포트 목록을 불러오지 못했습니다.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [currentTime]);

  useEffect(() => {
    if (!initialDate || !index || initialDate === selectedDate) return;
    if (reportsAvailableForKoreaDate(index.reports, currentTime).some((item) => item.displayDate === initialDate)) setSelectedDate(initialDate);
  }, [initialDate]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!selectedDate) return;
    let active = true;
    setLoading(true);
    setError("");
    loadMarketReport(selectedDate, index?.releaseId)
      .then((value) => {
        if (active) setReport(value);
      })
      .catch((reason: unknown) => {
        if (active) {
          setError(reason instanceof Error ? reason.message : "리포트를 불러오지 못했습니다.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [selectedDate, index?.releaseId, refresh]);

  useEffect(() => {
    if (!dashboardExpanded) return;
    const previousOverflow = document.body.style.overflow;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDashboardExpanded(false);
    };
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [dashboardExpanded]);

  const selectedMeta = useMemo(
    () => index?.reports.find((item) => item.displayDate === selectedDate),
    [index, selectedDate],
  );
  const availableReports = useMemo(
    () => reportsAvailableForKoreaDate(index?.reports ?? [], currentTime),
    [currentTime, index],
  );

  const state = report?.summary.state;
  const topSector = report?.summary.topSector;
  const weakestSector = report?.summary.weakestSector;
  const topTheme = report?.summary.topTheme;
  const tenYearRate = report?.macro.find((row) => text(row, "series") === "DGS10");
  const headlineCpi = report?.macro.find((row) => text(row, "series") === "CPIAUCSL");
  const eventSummary = report?.todayEvents.length
    ? report.todayEvents.slice(0, 2).map((row) => text(row, "event")).join(" · ")
    : "정기 발표 없음";
  const breadthAuditValue = report?.quality.ma50_breadth;
  const breadthAudit = breadthAuditValue && typeof breadthAuditValue === "object" && !Array.isArray(breadthAuditValue)
    ? breadthAuditValue as Record<string, unknown>
    : null;
  const breadthWindowStart = typeof breadthAudit?.window_start === "string" ? breadthAudit.window_start : "";
  const breadthWindowEnd = typeof breadthAudit?.window_end === "string" ? breadthAudit.window_end : "";
  const breadthEligible = typeof breadthAudit?.eligible_count === "number" ? breadthAudit.eligible_count : null;
  const breadthUniverse = typeof breadthAudit?.universe_count === "number" ? breadthAudit.universe_count : null;
  const breadthVerified = breadthAudit?.passed === true;

  const contents = report ? [
    { href: "#outlook", label: "오늘의 판단" },
    { href: "#summary", label: "시황 요약" },
    { href: "#kpis", label: "핵심 지표" },
    ...(report.macroAxes?.length ? [{ href: "#macro-axes", label: "매크로 환경" }] : []),
    { href: "#market", label: "주요 지수·자산" },
    { href: "#sectors", label: "섹터 상대강도 순위" },
    { href: "#themes", label: "테마 상대강도 순위" },
    { href: "#leaders", label: "섹터·테마별 대장주" },
    { href: "#macro", label: "주요 경제지표" },
    { href: "#calendar", label: "경제지표 발표 일정" },
    { href: "#news", label: "주요 뉴스" },
  ] : [];
  const archive = availableReports.map((item) => ({
    href: `/market/${item.displayDate}`,
    label: koreanDate(item.displayDate),
    detail: `미국장 ${koreanDate(item.marketDate)}`,
    active: item.displayDate === selectedDate,
    onClick: () => setSelectedDate(item.displayDate),
  }));
  const sidebar = <MarketSidebar contents={contents} archive={archive} />;

  return (
    <AppShell current="market" onOpenReport={onOpenReport} onOpenPortfolioReport={onOpenPortfolioReport} sidebar={sidebar}
      footerNote={report
        ? `시장 판단을 돕는 정보 자료 · 표시 기준 ${selectedMeta ? koreanDate(selectedMeta.displayDate) : koreanDate(report.displayDate)}`
        : "미국 시장의 흐름과 위험 요인을 정리하는 정보 자료"}>
        <div className="market-report-main">
          {loading && !report ? <div className="report-state-card">시장 리포트를 불러오는 중입니다.</div> : null}
          {error ? <div className="report-state-card is-error">{error}</div> : null}
          {!loading && !error && !report ? <div className="report-state-card">오늘 표시할 시장 리포트가 아직 없습니다.</div> : null}
          {report ? (
            <>
              <section className="report-hero">
                <div>
                  <span className="report-eyebrow">{koreanDate(report.displayDate)} · 한국 보고일</span>
                  {report.reconstructed && <p role="status">과거 데이터로 재작성한 리포트</p>}
                  <h1>전일 미국 증시 시황</h1>
                  <p>{text(state, "interpretation")}</p>
                </div>
                <dl className="report-date-card">
                  <div><dt>시장 국면</dt><dd>{text(state, "state")}</dd></div>
                  <div><dt>위험 수준</dt><dd>{text(state, "risk_level")}</dd></div>
                </dl>
              </section>

              <ReportOutlook report={report} />

              <section className="report-conclusion" id="summary">
                <div className="report-conclusion__copy">
                  <div className="report-section-label"><Sparkles size={16} /><span>요약</span></div>
                  <h2>시황 요약</h2>
                  <p className="report-conclusion__lead">시장 국면, 시장 폭, 상대강도 상위·하위 섹터와 테마를 정리했습니다.</p>
                  <ul>
                    <li><CircleCheck size={16} /><span>시장 국면은 <strong>{text(state, "state")}</strong>, 위험 수준은 <strong>{text(state, "risk_level")}</strong>입니다.</span></li>
                    <li><CircleCheck size={16} /><span>상승 종목 {plainPct(number(state, "breadth_positive_1d"))}, 50일선 상회 {plainPct(number(state, "breadth_above_ma50"))}, 200일선 상회 {plainPct(number(state, "breadth_above_ma200"))}입니다.</span></li>
                    <li><CircleCheck size={16} /><span>상대강도 1위 섹터는 <strong>{text(topSector, "sector_display", text(topSector, "sector"))}</strong>, 20일 상대수익률 {pct(number(topSector, "relative_20d"))}, {leaderSentence(text(topSector, "leader"))}</span></li>
                    <li><CircleCheck size={16} /><span>상대강도 1위 테마는 <strong>{text(topTheme, "theme")}</strong>, 20일 상대수익률 {pct(number(topTheme, "relative_20d"))}, {leaderSentence(text(topTheme, "leader"))}</span></li>
                    <li><CircleCheck size={16} /><span>상대강도 최하위 섹터는 <strong>{text(weakestSector, "sector_display", text(weakestSector, "sector"))}</strong>, 20일 상대수익률은 {pct(number(weakestSector, "relative_20d"))}입니다.</span></li>
                    <li><CircleCheck size={16} /><span>당일 경제지표 발표는 <strong>{eventSummary}</strong>입니다.</span></li>
                  </ul>
                  <section className="report-change-summary" aria-labelledby="report-change-summary-title">
                    <div className="report-change-summary__head">
                      <span>변동</span>
                      <strong id="report-change-summary-title">전일·직전 발표 대비</strong>
                    </div>
                    <div className="report-change-summary__grid">
                      <article>
                        <span>S&amp;P 500</span>
                        <DirectionalChange value={number(state, "sp500_return_1d")} unit="%" digits={1} multiplier={100} />
                        <small>전일 종가 대비</small>
                      </article>
                      <article>
                        <span>미국 10년물 금리</span>
                        <DirectionalChange value={number(tenYearRate, "change")} unit="%p" />
                        <small>직전 관측치 대비</small>
                      </article>
                      <article>
                        <span>CPI 전년비</span>
                        <DirectionalChange value={number(headlineCpi, "change")} unit="%p" />
                        <small>직전 발표 대비</small>
                      </article>
                      <article>
                        <span>1위 섹터 RS 점수 · {report.sectors.length}개 섹터 중</span>
                        <DirectionalChange value={number(topSector, "score_change_1d")} unit="점" digits={1} />
                        <small>{text(topSector, "sector_display", text(topSector, "sector"))} · {rankMovement(number(topSector, "rank_change_1d"))}</small>
                      </article>
                      <article>
                        <span>1위 테마 RS 점수 · {report.themes.length}개 테마 중</span>
                        <DirectionalChange value={number(topTheme, "score_change_1d")} unit="점" digits={1} />
                        <small>{text(topTheme, "theme")} · {rankMovement(number(topTheme, "rank_change_1d"))}</small>
                      </article>
                    </div>
                  </section>
                </div>
                <figure className="report-dashboard-figure">
                  <button
                    type="button"
                    className="report-dashboard-trigger"
                    aria-label="시장 차트 확대해서 보기"
                    aria-haspopup="dialog"
                    onClick={() => setDashboardExpanded(true)}
                  >
                    <img
                      key={report.displayDate}
                      src={report.dashboardImage ?? `/api/market-reports/${report.displayDate}/dashboard`}
                      alt={`${koreanDate(report.displayDate)} 미국 시장 차트`}
                      width={DASHBOARD_WIDTH}
                      height={DASHBOARD_HEIGHT}
                      loading="lazy"
                      decoding="async"
                      onError={(event) => useStaticDashboardFallback(event, report.displayDate)}
                    />
                    <span><Maximize2 size={14} /> 눌러서 확대</span>
                  </button>
                  <figcaption>네 그래프는 위치별로 아래처럼 읽습니다.</figcaption>
                  <div className="report-dashboard-guide" aria-label="시장 구조 그래프 읽는 법">
                    <article><strong>왼쪽 위 · 주요 지수</strong><span>S&amp;P 500의 최근 60거래일에 모든 지수 날짜를 맞춘 누적 등락률입니다. 값이 없는 날짜는 앞뒤 선을 연결하지 않습니다.</span></article>
                    <article><strong>오른쪽 위 · 섹터</strong><span>S&amp;P 500보다 최근 한 달간 얼마나 더 오르거나 덜 올랐는지 비교합니다.</span></article>
                    <article><strong>왼쪽 아래 · 테마</strong><span>테마 ETF의 최근 한 달 성과를 S&amp;P 500과 비교합니다.</span></article>
                    <article>
                      <strong>오른쪽 아래 · 시장 폭</strong>
                      <span>종가가 50일 이동평균선 위에 있는 종목 비율입니다. 50% 점선보다 높으면 과반 종목이 상승 추세에 있습니다.</span>
                      {breadthWindowStart && breadthWindowEnd ? (
                        <small className="report-dashboard-guide__audit">
                          현재 계산 {koreanDate(breadthWindowStart)}~{koreanDate(breadthWindowEnd)} · {breadthEligible ?? "—"}/{breadthUniverse ?? "—"}종목 · 원자료 검증 {breadthVerified ? "통과" : "확인 필요"}
                        </small>
                      ) : null}
                    </article>
                  </div>
                </figure>
              </section>

              {dashboardExpanded ? (
                <div
                  className="report-image-modal"
                  role="dialog"
                  aria-modal="true"
                  aria-label="시장 차트 확대 보기"
                  onClick={() => setDashboardExpanded(false)}
                >
                  <div className="report-image-modal__content" onClick={(event) => event.stopPropagation()}>
                    <div className="report-image-modal__head">
                      <div><strong>시장 차트</strong><span>{koreanDate(report.displayDate)}</span></div>
                      <button type="button" aria-label="확대 화면 닫기" onClick={() => setDashboardExpanded(false)}><X size={20} /></button>
                    </div>
                    <img
                      key={report.displayDate}
                      src={report.dashboardImage ?? `/api/market-reports/${report.displayDate}/dashboard`}
                      alt={`${koreanDate(report.displayDate)} 미국 시장 차트 확대 이미지`}
                      width={DASHBOARD_WIDTH}
                      height={DASHBOARD_HEIGHT}
                      onError={(event) => useStaticDashboardFallback(event, report.displayDate)}
                    />
                  </div>
                </div>
              ) : null}

              <div className="report-notice">
                <Clock3 size={16} />
                <div>
                  <span>리포트는 한국 평일 오전 7시 30분에 당일 날짜로 생성하도록 예약되어 있으며, 실제 게시는 늦어질 수 있습니다. 월요일과 미국 휴장일 다음 평일에는 가장 최근 미국 거래일 자료를 사용합니다.</span>
                  <ReportPublicationStatus product="market-reports" />
                </div>
              </div>

              <section className="report-kpis" id="kpis" aria-label="시장 핵심 지표">
                <article><span>S&amp;P 500 · 20일</span><strong>{pct(number(state, "sp500_return_20d"))}</strong><small>1일 {pct(number(state, "sp500_return_1d"))} · 52주 고점 대비 {pct(number(state, "sp500_drawdown_52w"))}</small></article>
                <article><span>50일선 위 종목 비율</span><strong>{plainPct(number(state, "breadth_above_ma50"))}</strong><small>200일선 {plainPct(number(state, "breadth_above_ma200"))}</small></article>
                <article><span>상대강도 1위 섹터</span><strong>{text(topSector, "sector_display", text(topSector, "sector"))}</strong><small>{text(topSector, "leader")}</small></article>
                <article><span>상대강도 1위 테마</span><strong>{text(topTheme, "theme")}</strong><small>{text(topTheme, "leader")}</small></article>
              </section>

              {report.macroAxes?.length ? (
                <section className="report-section" id="macro-axes">
                  <div className="report-section__head"><div><span>매크로 환경</span><h2>경기·물가·금리·투자심리</h2><p className="report-section-help">경기와 투자심리가 개선되고 금리·물가 부담이 낮아지면 주식에 우호적입니다. 상태와 근거가 같은 방향인지 확인하세요.</p></div><Activity size={19} /></div>
                  <div className="report-axis-grid">
                    {report.macroAxes.map((row) => (
                      <article className={toneClass(text(row, "tone"))} key={text(row, "axis")}>
                        <div><span>{text(row, "axis")}</span><strong>{text(row, "status")}</strong></div>
                        <p>{text(row, "evidence")}</p>
                        <small>{text(row, "market_read")}</small>
                      </article>
                    ))}
                  </div>
                </section>
              ) : null}

              {report.transmissions?.length ? (
                <section className="report-section">
                  <div className="report-section__head"><div><h2>매크로 변수와 시장 반응</h2><p className="report-section-help">각 카드에서 매크로 변수의 ‘변화’를 먼저 보고, 아래 ‘통상적 반응’과 ‘실제 반응’을 비교합니다. ‘반응 미미’는 실제 수익률 변화가 ±0.1% 미만이라는 뜻입니다.</p></div><TrendingUp size={19} /></div>
                  <div className="report-transmission-grid">
                    {report.transmissions.map((row) => (
                      <article key={text(row, "driver")}>
                        <div><span>{text(row, "driver")}</span><b>{transmissionConfirmation(row)}</b></div>
                        <strong>{text(row, "change")}</strong>
                        <p><em>통상적 반응</em>{text(row, "expected")}</p>
                        <small><em>실제 반응</em>{text(row, "observed")}</small>
                      </article>
                    ))}
                  </div>
                </section>
              ) : null}

              <section className="report-section" id="market">
                <div className="report-section__head report-section__head--market">
                  <div>
                    <span>지수·자산</span>
                    <h2>주요 지수·자산</h2>
                    <ol className="chart-phase-inline" aria-label="추세 국면: 약세에서 과열 순서">
                      {CHART_PHASES.map((phase) => <li key={phase.name} title={phase.description}>{phase.name}</li>)}
                    </ol>
                    <p className="chart-phase-inline__note">왼쪽은 약세·기반, 오른쪽은 상승·과열에 가깝습니다. 실제 가격은 단계를 건너뛰거나 되돌아갈 수 있습니다.</p>
                  </div>
                  <BarChart3 size={19} />
                </div>
                <div className="market-reading-guide">
                  <div><strong>지표 읽기</strong><p><b>1일</b>은 오늘 방향, <b>20일</b>은 약 한 달의 추세, <b>200일선 이격도</b>는 장기 추세와의 거리입니다. +면 200일선 위, −면 아래입니다.</p></div>
                  <div><strong>판단하기</strong><p>주가지수와 HYG가 오르고 VIX가 내리면 위험선호로 봅니다. 반대로 주가지수가 약하고 VIX가 오르거나 지표들이 엇갈리면 추격 매수보다 경계를 우선합니다.</p></div>
                </div>
                <div className="report-table-wrap">
                  <table>
                    <thead><tr><th>지수·자산</th><th>티커</th><th>1일</th><th>20일</th><th>200일선 이격도</th><th>추세 국면</th></tr></thead>
                    <tbody>{[...(report.indices ?? []), ...(report.risks ?? [])].map((row) => <tr key={`${text(row, "category")}-${text(row, "ticker")}`}><td>{text(row, "name")}</td><td>{standardTicker(text(row, "ticker"))}</td><td>{pct(number(row, "return_1d"))}</td><td>{pct(number(row, "return_20d"))}</td><td>{pct(number(row, "ma200_gap"))}</td><td><span className={`phase-pill ${phaseClass(text(row, "chart_phase"))}`}>{text(row, "chart_phase")}</span></td></tr>)}</tbody>
                  </table>
                </div>
              </section>

              <div className="report-two-column">
                <section className="report-section" id="sectors">
                  <div className="report-section__head"><div><span>섹터</span><h2>섹터 상대강도 순위</h2><p className="report-section-help">상대강도(RS) 점수는 섹터에 속한 S&amp;P 500 종목들의 평균 수익률을 S&amp;P 500과 5·20·60일 기간으로 비교하고, 50일선 위 종목 비율을 더해 11개 섹터끼리 0~100 백분위로 매긴 값입니다. 상위 섹터의 대장주까지 오르면 상승이 넓게 확산된 것으로 봅니다.</p></div><TrendingUp size={19} /></div>
                  <div className="report-rank-list">{report.sectors.map((row) => <article key={text(row, "sector")}><b>{fixed(number(row, "rank"), 0)}</b><div><strong>{text(row, "sector_display", text(row, "sector"))}</strong><span>{text(row, "leader")}</span></div><div className="rank-metric"><strong>{fixed(number(row, "sector_score"), 1)}</strong><span>20일 상대 {pct(number(row, "relative_20d"))}</span></div></article>)}</div>
                </section>
                <section className="report-section" id="themes">
                  <div className="report-section__head"><div><span>테마</span><h2>테마 상대강도 순위</h2><p className="report-section-help">상대강도(RS) 점수는 테마 ETF의 수익률을 S&amp;P 500과 5·20·60일 기간으로 비교하고, 테마 대표 종목(5~8개) 중 50일선 위 종목 비율을 더해 8개 테마끼리 0~100 백분위로 매긴 값입니다. 섹터 점수와 집단이 달라 서로 비교하지 않습니다. 상위 테마의 대장주까지 강하면 단기 주도 테마로 봅니다.</p></div><TrendingUp size={19} /></div>
                  <div className="report-rank-list">{report.themes.map((row) => <article key={text(row, "theme")}><b>{fixed(number(row, "rank"), 0)}</b><div><strong>{text(row, "theme")} <small>{text(row, "proxy")}</small></strong><span>{text(row, "leader")}</span></div><div className="rank-metric"><strong>{fixed(number(row, "theme_score"), 1)}</strong><span>20일 상대 {pct(number(row, "relative_20d"))}</span></div></article>)}</div>
                </section>
              </div>

              <section className="report-section" id="leaders">
                <div className="report-section__head"><div><span>대장주</span><h2>섹터·테마별 대장주</h2><p className="report-section-help">20일·60일 수익률이 모두 +이고 추세 국면도 상승권이면 주도력이 유지되는 것으로 봅니다. 리스크 요인은 매수 전 확인할 조건입니다.</p></div><TrendingUp size={19} /></div>
                <div className="report-table-wrap"><table><thead><tr><th>구분</th><th>섹터·테마</th><th>회사명(티커)</th><th>20일</th><th>60일</th><th>추세 국면</th><th>리스크 요인</th></tr></thead><tbody>{leadersByRank(report).map((row) => <tr key={`${text(row, "scope")}-${text(row, "group")}`}><td>{text(row, "scope") === "sector" ? "섹터" : "테마"}</td><td>{text(row, "group_display", text(row, "group"))}</td><td><strong>{text(row, "company_ticker")}</strong></td><td>{pct(number(row, "return_20d"))}</td><td>{pct(number(row, "return_60d"))}</td><td><span className={`phase-pill ${phaseClass(text(row, "chart_phase"))}`}>{text(row, "chart_phase")}</span></td><td>{text(row, "risk_note")}</td></tr>)}</tbody></table></div>
              </section>

              <section className="report-section" id="macro">
                <div className="report-section__head"><div><span>경제지표</span><h2>주요 경제지표</h2><p className="report-section-help">최근값보다 전기 대비 변화와 해석을 함께 보세요. 금리·달러 상승은 성장주 부담, 경기 개선은 경기민감주에 우호적인 경우가 많습니다.</p></div><BarChart3 size={19} /></div>
                <div className="report-table-wrap"><table><thead><tr><th>지표</th><th>최근값</th><th>전기 대비</th><th>기준일</th><th>해석</th></tr></thead><tbody>{report.macro.map((row) => <tr key={text(row, "series")}><td>{text(row, "indicator")}</td><td>{fixed(number(row, "value"))}{text(row, "unit", "")}</td><td><DirectionalChange value={number(row, "change")} unit={text(row, "unit", "") === "%" ? "%p" : text(row, "unit", "")} /></td><td>{koreanDate(text(row, "observation_date"))}</td><td>{text(row, "interpretation")}</td></tr>)}</tbody></table></div>
              </section>

              <section className="report-section" id="calendar">
                <div className="report-section__head"><div><span>일정</span><h2>경제지표 발표 일정</h2><p className="report-section-help">발표 전후에는 변동성이 커질 수 있습니다. 일정은 방향 예측보다 신규 진입·주문 시점을 조절하는 데 사용하세요.</p></div><CalendarDays size={19} /></div>
                <div className="report-table-wrap"><table><thead><tr><th>구분</th><th>미 동부시간</th><th>발표</th><th>해석 기준</th></tr></thead><tbody>{report.todayEvents.map((row) => <tr key={`today-${text(row, "event")}`}><td>해당 거래일</td><td>{text(row, "event_time").replace("T", " ").slice(0, 16)}</td><td>{text(row, "event")}</td><td>{text(row, "interpretation")}</td></tr>)}{report.upcomingEvents.map((row) => <tr key={`next-${text(row, "event_time")}-${text(row, "event")}`}><td>예정</td><td>{text(row, "event_time").replace("T", " ").slice(0, 16)}</td><td>{text(row, "event")}</td><td>{text(row, "interpretation")}</td></tr>)}{report.todayEvents.length + report.upcomingEvents.length === 0 ? <EmptyRow columns={4}>수집된 공식 일정이 없습니다.</EmptyRow> : null}</tbody></table></div>
              </section>

              <section className="report-section" id="news">
                <div className="report-section__head"><div><span>뉴스</span><h2>주요 뉴스와 시장 반응</h2><p className="report-section-help">좋은 뉴스에도 가격이 오르지 않으면 신호가 약하고, 나쁜 뉴스에도 버티면 수급이 강할 수 있습니다. 제목보다 주가 반영 여부를 먼저 보세요.</p></div><Newspaper size={19} /></div>
                <div className="report-news-list">
                  {(report.newsClusters?.length ? report.newsClusters : report.news).slice(0, REPORT_NEWS_LIMIT).map((row) => (
                    <article key={text(row, "url")}>
                      <div><span>{text(row, "topic")}</span><small>{text(row, "sources", text(row, "source"))}</small></div>
                      <a href={text(row, "url", "#")} target="_blank" rel="noreferrer"><strong>{text(row, "headline", text(row, "title"))}</strong><ExternalLink size={14} /></a>
                      <p>{text(row, "tone")}; {text(row, "interpretation")}</p>
                      {text(row, "price_confirmation", "") ? <small className="report-price-check">{text(row, "price_confirmation", "")}</small> : null}
                    </article>
                  ))}
                </div>
                <p className="report-news-more"><Link href="/news">뉴스 전체 보기 →</Link></p>
              </section>

            </>
          ) : null}
        </div>
    </AppShell>
  );
}

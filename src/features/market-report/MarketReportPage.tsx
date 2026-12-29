import { useEffect, useMemo, useState, type ReactNode } from "react";
import { StackTable } from "../../components/ui/table";
import { useReportRefresh } from "../../api/useReportRefresh";
import SceneArt from "../../components/SceneArt";
import ReportPublicationStatus from "../../components/ReportPublicationStatus";
import { CalendarDays, Database, X } from "lucide-react";

import {
  loadMarketReport,
  loadMarketReportIndex,
  reportsAvailableForKoreaDate,
  selectReportForKoreaDate,
  type MarketReportBundle,
  type MarketReportIndex,
  type MarketReportRow,
} from "../../api/marketReports";
import AppShell from "../../components/AppShell";
import DaySection from "./DaySection";
import DriversSection from "./DriversSection";
import IssueCards from "./IssueCards";
import InfoTip, { TitleWithInfo } from "./InfoTip";
import LeadershipSection from "./LeadershipSection";
import MacroSection from "./MacroSection";
import MarketSidebar from "./MarketSidebar";
import MarketTabs from "./MarketTabs";
import NoNewSession from "./NoNewSession";
import MarketStructureSection, { DASHBOARD_HEIGHT, DASHBOARD_WIDTH, dashboardSrc, showStaticDashboard } from "./MarketStructureSection";
import { leadersByRank } from "./outlookRules";
import { EmptyEarnings, EmptyEvents, EstimatedEarningsNote } from "./EmptySchedule";
import PhoneFold from "./PhoneFold";
import { PageSkeleton } from "../../components/ui/skeleton";
import ReportOutlook from "./ReportOutlook";
import { PhaseLine } from "../trading/PhaseCard";
import ChangesSection from "./ChangesSection";
import { previousSessionReport, sessionChanges } from "./sessionChanges";
import { eventClock, eventLabel, isTradeDay, scheduledEarnings, scheduledEvents } from "./summaryRules";
import { fixed, koreanDate, number, pct, phaseClass, signedChange, text } from "./reportFormat";
import "./marketReportPage.css";

interface MarketReportPageProps {
  onOpenReport?: () => void;
  onOpenPortfolioReport?: () => void;
  now?: Date;
  /** Report date from the URL (/market/YYYY-MM-DD). Honoured only when that report is available under the existing rule. */
  initialDate?: string;
}

/** Monthly series are published per month; their observation date is the month they cover. */
// FEDFUNDS and PPIACO stay listed so reports published before their removal still read as monthly.
const MONTHLY_SERIES = new Set(["FEDFUNDS", "CPIAUCSL", "CPILFESL", "PPIACO", "PCEPI", "UNRATE", "PAYEMS", "RSAFS", "INDPRO"]);

function observationLabel(row: MarketReportRow): string {
  const value = text(row, "observation_date", "");
  if (MONTHLY_SERIES.has(text(row, "series")) && /^\d{4}-\d{2}/.test(value)) {
    return `${value.slice(0, 4)}년 ${Number(value.slice(5, 7))}월분`;
  }
  return koreanDate(value);
}

/** Counts (천 명) read as whole numbers with separators; rates keep two decimals. */
function macroValue(row: MarketReportRow): string {
  const value = number(row, "value");
  const unit = text(row, "unit", "");
  if (value === null) return "—";
  return unit === "천 명" ? `${Math.round(value).toLocaleString("ko-KR")}${unit}` : `${fixed(value)}${unit}`;
}

function MacroChange({ row }: { row: MarketReportRow }) {
  const value = number(row, "change");
  const unit = text(row, "unit", "");
  const direction = value === null || value === 0 ? "flat" : value > 0 ? "up" : "down";
  return <span className={`directional-change is-${direction}`}>{signedChange(value, unit === "%" ? "%p" : unit, unit === "천 명" ? 0 : 2)}</span>;
}

function EmptyRow({ columns, children }: { columns: number; children: ReactNode }) {
  return (
    <tr>
      <td className="report-empty" colSpan={columns}>{children}</td>
    </tr>
  );
}

/** Theme leader rows that are the same stock as a sector leader. */
function sharedLeaderTickers(report: MarketReportBundle): Set<string> {
  const sectorTickers = new Set(report.leaders.filter((row) => text(row, "scope") === "sector").map((row) => text(row, "ticker", "")).filter(Boolean));
  return new Set(report.leaders.filter((row) => text(row, "scope") === "theme" && sectorTickers.has(text(row, "ticker", ""))).map((row) => text(row, "ticker", "")));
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
  const [previousReport, setPreviousReport] = useState<MarketReportBundle | null>(null);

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

  // The previous US session's report, for the 전일 대비 변화 paragraphs.
  const previousDate = report && index ? previousSessionReport(index.reports, report.displayDate)?.displayDate : undefined;
  useEffect(() => {
    setPreviousReport(null);
    if (!previousDate) return;
    let active = true;
    loadMarketReport(previousDate, index?.releaseId)
      .then((value) => { if (active) setPreviousReport(value); })
      .catch(() => { /* The comparison is optional; the report itself still shows. */ });
    return () => { active = false; };
  }, [previousDate, index?.releaseId]);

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

  const changes = report && index ? sessionChanges(report, previousReport?.displayDate === previousDate ? previousReport ?? undefined : undefined, index.reports) : [];
  const contents = [
    { href: "#outlook", label: "핵심 요약" },
    { href: "#issues", label: "오늘의 이슈" },
    ...(!report || changes.length ? [{ href: "#changes", label: "전일 대비 변화" }] : []),
    { href: "#day", label: "전일 시장" },
    { href: "#drivers", label: "움직임 배경" },
    { href: "#leadership", label: "주도 업종과 대장주" },
    { href: "#structure", label: "지수 추세와 위험" },
    { href: "#macro-axes", label: "경제 배경" },
    { href: "#watch", label: "다음 일정" },
    { href: "#raw-data", label: "원자료" },
  ].map((item, i) => ({ ...item, label: `${i + 1} · ${item.label}` }));
  const archive = availableReports.map((item) => ({
    href: `/market/${item.displayDate}`,
    label: koreanDate(item.displayDate),
    detail: `미국장 ${koreanDate(item.marketDate)}`,
    active: item.displayDate === selectedDate,
    onClick: () => setSelectedDate(item.displayDate),
  }));
  const sidebar = <MarketSidebar contents={contents} archive={archive} />;
  // A chosen date without its report yet is still loading (the list arrives before the report).
  const pending = !report && !error && (loading || Boolean(selectedDate));
  const shared = report ? sharedLeaderTickers(report) : new Set<string>();

  return (
    <AppShell current="market" onOpenReport={onOpenReport} onOpenPortfolioReport={onOpenPortfolioReport} sidebar={sidebar}
      footerNote={report
        ? `시장 판단을 돕는 정보 자료 · 표시 기준 ${selectedMeta ? koreanDate(selectedMeta.displayDate) : koreanDate(report.displayDate)}`
        : "미국 시장의 흐름과 위험 요인을 정리하는 정보 자료"}>
        <div className="market-report-main">
          <div className="mb-4 flex"><MarketTabs current="daily" /></div>
          {pending ? <PageSkeleton label="시장 리포트를 불러오는 중입니다." blocks={["h-28", "h-[32rem] md:h-96", "h-96", "h-72"]} /> : null}
          {error ? <div className="report-state-card is-error">{error}</div> : null}
          {!pending && !error && !report ? <div className="report-state-card">오늘 표시할 시장 리포트가 아직 없습니다.</div> : null}
          {report ? (
            <>
              <section className="scene-header report-hero">
                <div className="flex min-w-0 flex-col justify-center gap-2 px-5 pt-5 md:py-6 md:pr-0 md:pl-7">
                  <span className="report-eyebrow">{koreanDate(report.displayDate)} · 한국 보고일 · 미국장 {koreanDate(report.marketDate)}</span>
                  <h1>미국 증시 시황</h1>
                  {report.reconstructed && <p role="status">과거 데이터로 재작성한 리포트</p>}
                  {index && <NoNewSession report={report} reports={index.reports} className="report-holiday-note" />}
                  <div className="report-hero__status">
                    <ReportPublicationStatus product="market-reports" />
                    <InfoTip label="게시 일정">리포트는 한국 평일 오전 7시 30분에 당일 날짜로 생성하도록 예약되어 있고, 그때 게시되지 못하면 같은 날 오전 9시 30분과 11시 30분 예약 실행에서 다시 시도합니다. 예약 시각은 실행을 보장하지 않으며 실제 게시는 늦어질 수 있습니다. 월요일과 미국 휴장일 다음 평일에는 가장 최근 미국 거래일 자료를 사용합니다.</InfoTip>
                  </div>
                </div>
                <div className="scene-header__art"><SceneArt name="lookout" /></div>
              </section>

              <ReportOutlook report={report} />
              <IssueCards key={report.displayDate} report={report} />
              <PhaseLine report={report} />
              <ChangesSection changes={changes} />
              <PhoneFold title="전일 시장"><DaySection report={report} /></PhoneFold>
              <PhoneFold title="움직임 배경"><DriversSection report={report} /></PhoneFold>
              <PhoneFold title="주도 업종과 대장주"><LeadershipSection report={report} /></PhoneFold>
              <PhoneFold title="지수 추세와 위험"><MarketStructureSection report={report} onExpandChart={() => setDashboardExpanded(true)} /></PhoneFold>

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
                      src={dashboardSrc(report)}
                      alt={`${koreanDate(report.displayDate)} 미국 시장 차트 확대 이미지`}
                      width={DASHBOARD_WIDTH}
                      height={DASHBOARD_HEIGHT}
                      onError={(event) => showStaticDashboard(event, report.displayDate)}
                    />
                  </div>
                </div>
              ) : null}

              <PhoneFold title="경제 배경"><MacroSection report={report} /></PhoneFold>

              <PhoneFold title="다음 일정">
              <section className="report-section" id="watch">
                <div className="report-section__head"><div><TitleWithInfo title="다음 일정" label="다음 일정" info="발표·실적 전후에는 변동성이 커질 수 있습니다. 매매일 일정에 따른 대응은 매매 리포트(/trading)에서 봅니다. 경제지표 시각은 미국 동부시간, 실적일은 미국 날짜이며 발표 시각은 회사 사정으로 바뀔 수 있습니다." /></div><CalendarDays size={19} /></div>
                <h3 className="report-section__subtitle" id="calendar">경제지표 발표</h3>
                <StackTable className="report-table-wrap"><table><thead><tr><th>미 동부시간</th><th>발표</th><th>해석 기준</th></tr></thead><tbody>{scheduledEvents(report).map((row) => <tr key={`${text(row, "event_time")}-${text(row, "event")}`}><td>{eventClock(text(row, "event_time"))}{isTradeDay(report, text(row, "event_time")) ? <small> · 이번 거래일</small> : null}</td><td>{eventLabel(text(row, "event"))}<small> · {text(row, "event")}</small></td><td>{text(row, "interpretation")}</td></tr>)}{scheduledEvents(report).length === 0 ? <EmptyRow columns={3}><EmptyEvents report={report} /></EmptyRow> : null}</tbody></table></StackTable>
                <h3 className="report-section__subtitle" id="earnings">주요 실적 발표</h3>
                <EstimatedEarningsNote report={report} />
                <StackTable className="report-table-wrap"><table><thead><tr><th>미국 날짜</th><th>회사(티커)</th><th>발표 시점</th><th>EPS 예상</th></tr></thead><tbody>{scheduledEarnings(report).map((row) => <tr key={`${text(row, "report_date")}-${text(row, "symbol")}`}><td>{koreanDate(text(row, "report_date"))}{row.estimated === true ? <small> · 예상</small> : null}{isTradeDay(report, text(row, "report_date")) ? <small> · 이번 거래일</small> : null}</td><td>{text(row, "name")} ({text(row, "symbol")})</td><td>{text(row, "timing")}</td><td>{text(row, "eps_forecast")}</td></tr>)}{scheduledEarnings(report).length === 0 ? <EmptyRow columns={4}><EmptyEarnings report={report} /></EmptyRow> : null}</tbody></table></StackTable>
              </section>
              </PhoneFold>

              <details className="report-section report-raw" id="raw-data">
                <summary className="report-section__head"><div><h2>경제지표·대장주 원자료</h2></div><Database size={19} /></summary>
                <TitleWithInfo
                  level={3}
                  title="주요 경제지표"
                  label="주요 경제지표"
                  info="전기 대비 변화는 부호(+/−)로 표시합니다. 월간 지표의 기준 시점은 그 지표가 다루는 달이며, 발표는 보통 다음 달에 나옵니다."
                />
                <StackTable className="report-table-wrap" id="macro"><table><thead><tr><th>지표</th><th>최근값</th><th>전기 대비</th><th>기준 시점</th><th>해석</th></tr></thead><tbody>{report.macro.map((row) => <tr key={text(row, "series")}><td>{text(row, "indicator")}</td><td>{macroValue(row)}</td><td><MacroChange row={row} /></td><td>{observationLabel(row)}</td><td>{text(row, "interpretation")}</td></tr>)}</tbody></table></StackTable>
                <TitleWithInfo
                  level={3}
                  title="전체 대장주"
                  label="대장주 표"
                  info="20일·60일은 종목 자체의 수익률이며, 순위표의 ‘20일 상대’(S&P 500 대비)와 기준이 다릅니다. 테마 대장주가 섹터 대장주와 같은 종목이면 표시합니다."
                />
                <StackTable className="report-table-wrap" id="leaders"><table><thead><tr><th>구분</th><th>섹터·테마</th><th>회사명(티커)</th><th>20일 수익률</th><th>60일 수익률</th><th>추세 국면</th><th>리스크 요인</th></tr></thead><tbody>{leadersByRank(report).map((row) => <tr key={`${text(row, "scope")}-${text(row, "group")}`}><td>{text(row, "scope") === "sector" ? "섹터" : "테마"}</td><td>{text(row, "group_display", text(row, "group"))}</td><td><strong>{text(row, "company_ticker")}</strong>{text(row, "scope") === "theme" && shared.has(text(row, "ticker", "")) ? <small> · 섹터 대장주와 같은 종목</small> : null}</td><td>{pct(number(row, "return_20d"))}</td><td>{pct(number(row, "return_60d"))}</td><td><span className={`phase-pill ${phaseClass(text(row, "chart_phase"))}`}>{text(row, "chart_phase")}</span></td><td>{text(row, "risk_note")}</td></tr>)}</tbody></table></StackTable>
              </details>
            </>
          ) : null}
        </div>
    </AppShell>
  );
}

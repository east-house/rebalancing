/**
 * 핵심 요약: one line per part of the report, each built from that part's numbers, so the summary
 * can be read on its own and every line links down to the section that holds the detail.
 * Rule-based: no text is written by a language model. Dates are shown as the report states them
 * (US Eastern clock for events, US calendar date for earnings); nothing is converted.
 */
import type { MarketReportBundle, MarketReportRow } from "../../api/marketReports";
import { axisName } from "./macroAxes";
import { minusSigns } from "./reportFormat";
import { candidates, evidence, marketStructure, rotation, turnSignals } from "./outlookRules";
import { linkVerdict, themeLinks } from "./themeLinks";

const num = (row: MarketReportRow | null | undefined, key: string): number | null => {
  const value = row?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
};
const str = (row: MarketReportRow | null | undefined, key: string): string => {
  const value = row?.[key];
  return value === null || value === undefined ? "" : String(value).trim();
};
const sign = (value: number) => (value > 0 ? "+" : value < 0 ? "−" : "");
const signed = (value: number, digits = 1) => `${sign(value)}${Math.abs(value * 100).toFixed(digits)}%`;
const signedPoint = (value: number) => `${sign(value)}${Math.abs(value).toFixed(2)}%p`;
const shortName = (display: string, fallback: string) => display.split(" (")[0] || fallback;
const byName = (rows: MarketReportRow[] | undefined, name: string) => rows?.find((row) => str(row, "name") === name);
const byTicker = (rows: MarketReportRow[] | undefined, ticker: string) => rows?.find((row) => str(row, "ticker") === ticker);
const macroRow = (report: MarketReportBundle, series: string) => report.macro.find((row) => str(row, "series") === series);
const sectorName = (row: MarketReportRow) => shortName(str(row, "sector_display"), str(row, "sector"));

/** An S&P 500 day move smaller than this is called flat. */
const FLAT_MOVE = 0.002;
const SUMMARY_EVENTS = 3;
const SUMMARY_EARNINGS = 3;

/** Release names the calendar carries in English → the names used on this page. */
const EVENT_NAMES: Array<[RegExp, string]> = [
  [/employment situation/i, "고용보고서"],
  [/job openings/i, "구인 보고서(JOLTS)"],
  [/consumer price index/i, "소비자물가(CPI)"],
  [/producer price index/i, "생산자물가(PPI)"],
  // Regional BEA releases share words with the national ones; they are not the market-moving GDP/PCE.
  [/by (county|state|metropolitan)/i, "지역별 GDP·소득"],
  [/personal income and outlays|personal income, and outlays/i, "개인소득·PCE 물가"],
  [/gross domestic product|\bgdp\b/i, "GDP"],
  [/retail/i, "소매판매"],
  [/industrial production/i, "산업생산"],
  [/fomc|federal open market/i, "FOMC"],
];

export function eventLabel(event: string): string {
  return EVENT_NAMES.find(([pattern]) => pattern.test(event))?.[1] ?? event;
}

/** "12/04 08:30" from the report's US Eastern event time text, read as written (no conversion). */
export function eventClock(value: string): string {
  const match = /^\d{4}-(\d{2})-(\d{2})[ T](\d{2}:\d{2})/.exec(value);
  return match ? `${match[1]}/${match[2]} ${match[3]}` : value;
}

/** Next calendar day of a "YYYY-MM-DD" date, as text (no time zone involved). */
function nextDay(date: string): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + 1);
  return value.toISOString().slice(0, 10);
}

/**
 * First US date the report's schedule covers: the session the reader acts on (tradeDate). Reports
 * published before tradeDate existed fall back to the day after the market date, where their
 * upcoming window already began. Releases on the market date itself are past, not upcoming.
 */
export function scheduleStart(report: MarketReportBundle): string {
  return report.tradeDate ?? nextDay(report.marketDate);
}

/** Official releases from the schedule start on (US Eastern dates as written). */
export function scheduledEvents(report: MarketReportBundle): MarketReportRow[] {
  const start = scheduleStart(report);
  return report.upcomingEvents.filter((row) => str(row, "event_time").slice(0, 10) >= start);
}

/** Earnings from the schedule start on (US dates as written). */
export function scheduledEarnings(report: MarketReportBundle): MarketReportRow[] {
  const start = scheduleStart(report);
  return (report.earnings ?? []).filter((row) => str(row, "report_date").slice(0, 10) >= start);
}

/** True when a US date is the session this report is read for. */
export function isTradeDay(report: MarketReportBundle, usDate: string): boolean {
  return Boolean(report.tradeDate) && usDate.slice(0, 10) === report.tradeDate;
}

export interface SummaryPoint { label: string; text: string; href: string }
export interface ReportSummary { headline: string; points: SummaryPoint[]; actions: string[] }

function dayMove(report: MarketReportBundle): { word: string; text: string } | null {
  const move = num(byName(report.indices, "S&P 500"), "return_1d");
  if (move === null) return null;
  const indexParts = ([["S&P 500", "S&P 500"], ["나스닥100", "Nasdaq 100"], ["러셀2000", "Russell 2000"]] as const)
    .flatMap(([label, name]) => {
      const value = num(byName(report.indices, name), "return_1d");
      return value === null ? [] : [`${label} ${signed(value)}`];
    });
  const vix = num(byTicker(report.risks, "^VIX"), "return_1d");
  const sectors = report.sectors
    .filter((row) => num(row, "return_1d") !== null)
    .sort((a, b) => (num(b, "return_1d") ?? 0) - (num(a, "return_1d") ?? 0));
  const label = (row: MarketReportRow) => `${sectorName(row)} ${signed(num(row, "return_1d") ?? 0)}`;
  const sectorText = sectors.length >= 2
    ? ` 업종은 ${label(sectors[0])}가 가장 강했고 ${label(sectors[sectors.length - 1])}가 가장 약했습니다.`
    : "";
  const word = Math.abs(move) < FLAT_MOVE ? "보합" : move > 0 ? "상승" : "하락";
  return { word, text: `${indexParts.join(", ")}${vix !== null ? `, VIX ${signed(vix)}` : ""}.${sectorText}` };
}

/** The 10-year yield counts as a same-day driver only when it was observed on the market date. */
export function rateIsSameSession(report: MarketReportBundle): boolean {
  return str(macroRow(report, "DGS10"), "observation_date").slice(0, 10) === report.marketDate;
}

function drivers(report: MarketReportBundle): string {
  const parts: string[] = [];
  const ten = macroRow(report, "DGS10");
  const tenValue = num(ten, "value");
  const tenChange = num(ten, "change");
  if (tenValue !== null) {
    parts.push(rateIsSameSession(report) && tenChange !== null
      ? `10년물 금리 ${tenValue.toFixed(2)}%(${signedPoint(tenChange)})`
      : `10년물 금리 당일 값 없음(${str(ten, "observation_date").slice(0, 10)} ${tenValue.toFixed(2)}%)`);
  }
  for (const [ticker, label] of [["UUP", "달러"], ["CL=F", "유가"], ["GC=F", "금"]] as const) {
    const value = num(byTicker(report.risks, ticker), "return_1d");
    if (value !== null) parts.push(`${label} ${signed(value)}`);
  }
  const news = report.newsClusters?.[0];
  const reaction = minusSigns(str(news, "price_confirmation").replace(/^[^:]*:\s*/, ""));
  const newsText = news ? ` 뉴스 1순위: ${str(news, "topic")}${reaction ? `(${reaction})` : ""}.` : "";
  return `${parts.length ? `${parts.join(", ")}.` : ""}${newsText}`.trim();
}

function trend(report: MarketReportBundle): string {
  const state = report.summary.state;
  const gap50 = num(state, "sp500_ma50_gap");
  const gap200 = num(state, "sp500_ma200_gap");
  const breadth = num(state, "breadth_above_ma50");
  const signals = turnSignals(report);
  const met = signals.filter((signal) => signal.met).length;
  const indexEvidence = evidence(report).find((item) => item.label === "지수")?.value ?? "";
  const position = [
    `S&P 500 ${str(state, "state") || "국면 자료 없음"}`,
    gap50 !== null ? `50일선 대비 ${signed(gap50)}` : "",
    gap200 !== null ? `200일선 대비 ${signed(gap200)}` : "",
    indexEvidence,
  ].filter(Boolean).join(", ");
  const structure = marketStructure(report).detail
    || (breadth !== null ? `50일선 위 종목이 ${(breadth * 100).toFixed(1)}%입니다.` : "");
  return [
    `${position}.`,
    structure,
    `지수 회복 조건 ${met}/${signals.length} 충족, 위험 수준 ${str(state, "risk_level") || "—"}.`,
  ].filter(Boolean).join(" ");
}

function leadership(report: MarketReportBundle): string {
  const ranked = [...report.sectors].sort((a, b) => (num(a, "rank") ?? 99) - (num(b, "rank") ?? 99));
  const flow = rotation(report.sectors, num(report.summary.state, "breadth_above_ma50"));
  const link = linkVerdict(themeLinks(report));
  const leaders = candidates(report).map((row) => row.leader.replace(/ \([^)]*\)$/, "").replace(/ \(The\)$/, ""));
  const parts = [
    ranked.length ? `상위 ${ranked.slice(0, 3).map(sectorName).join("·")}, 하위 ${ranked.slice(-2).map(sectorName).join("·")}${flow ? `(${flow.verdict})` : ""}` : "",
    link ? `테마: ${link.lead}` : "",
    leaders.length ? `관찰 대장주 ${leaders.join("·")}` : "",
  ].filter(Boolean);
  return parts.length ? `${parts.join(". ")}.` : "";
}

function background(report: MarketReportBundle): string {
  const axes = (report.macroAxes ?? []).map((row) => `${axisName(str(row, "axis"))} ${str(row, "status")}`);
  const cpi = macroRow(report, "CPIAUCSL");
  const pce = macroRow(report, "PCEPI");
  const prices = [
    num(cpi, "value") !== null ? `CPI ${num(cpi, "value")!.toFixed(2)}%` : "",
    num(pce, "value") !== null ? `PCE ${num(pce, "value")!.toFixed(2)}%` : "",
  ].filter(Boolean).join(", ");
  const month = /^\d{4}-(\d{2})/.exec(str(cpi, "observation_date"));
  const monthText = month ? `(${Number(month[1])}월분, 월간 자료)` : "";
  return [axes.join(" · "), prices ? `물가 전년비 ${prices}${monthText}` : ""].filter(Boolean).join(". ") + ".";
}

function upcoming(report: MarketReportBundle): string {
  const events = scheduledEvents(report)
    .slice(0, SUMMARY_EVENTS)
    .map((row) => `${eventClock(str(row, "event_time"))} ${eventLabel(str(row, "event"))}`);
  const earnings = scheduledEarnings(report)
    .sort((a, b) => (num(b, "market_cap") ?? 0) - (num(a, "market_cap") ?? 0))
    .slice(0, SUMMARY_EARNINGS)
    .map((row) => `${str(row, "symbol")}(${str(row, "report_date").slice(5, 10).replace("-", "/")})`);
  return [
    events.length ? `지표 ${events.join(", ")}(미 동부시간)` : "예정된 주요 지표 없음",
    earnings.length ? `실적 ${earnings.join(", ")}` : "",
  ].filter(Boolean).join(". ") + ".";
}

/** Response lines: the index/stock split from the market structure, plus what today's data adds. */
function actions(report: MarketReportBundle): string[] {
  const extra: string[] = [];
  const inflation = (report.macroAxes ?? []).find((row) => str(row, "axis") === "물가");
  if (str(inflation, "status") === "재가속") {
    extra.push("물가: 물가 상승률이 다시 오르는 구간이라 금리에 민감한 성장주 비중 확대는 서두르지 않습니다.");
  }
  const big = scheduledEvents(report)
    .find((row) => /employment situation|consumer price index|fomc|federal open market/i.test(str(row, "event")));
  if (big) {
    extra.push(`일정: ${eventClock(str(big, "event_time"))}(미 동부시간) ${eventLabel(str(big, "event"))} 전후로 변동성이 커질 수 있어 신규 매수는 나눠서 합니다.`);
  }
  return [...marketStructure(report).actions, ...extra];
}

export function reportSummary(report: MarketReportBundle): ReportSummary {
  const move = dayMove(report);
  const structure = marketStructure(report);
  const candidatesPoints: Array<SummaryPoint | null> = [
    move ? { label: "전일 시장", text: move.text, href: "#day" } : null,
    { label: "움직임 배경", text: drivers(report), href: "#drivers" },
    { label: "추세·위험", text: trend(report), href: "#structure" },
    { label: "주도 업종", text: leadership(report), href: "#leadership" },
    report.macroAxes?.length ? { label: "경제 배경", text: background(report), href: "#macro-axes" } : null,
    { label: "다음 일정", text: upcoming(report), href: "#watch" },
  ];
  return {
    headline: move ? `전일 ${move.word} · ${structure.headline}` : structure.headline,
    points: candidatesPoints.filter((point): point is SummaryPoint => Boolean(point?.text)),
    actions: actions(report),
  };
}

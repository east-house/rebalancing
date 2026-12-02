import { describe, expect, it } from "vitest";

import type { MarketReportBundle } from "../../api/marketReports";
import {
  eventClock, eventLabel, isTradeDay, rateIsSameSession, reportSummary, scheduledEarnings, scheduledEvents, scheduleStart,
} from "./summaryRules";

// Shaped on the 2026-11-30 report (US session 2026-11-27).
const report = {
  schemaVersion: 2,
  displayDate: "2026-11-30",
  marketDate: "2026-11-27",
  summary: {
    state: {
      state: "조정", risk_level: "보통", breadth_above_ma50: 0.633, sp500_ma50_gap: -0.012, sp500_ma200_gap: -0.0066,
      vix: 23.8, cap_vs_equal_weight_20d_gap: -0.047, ndx_drawdown_52w: -0.144,
    },
  },
  indices: [
    { name: "S&P 500", ticker: "^GSPC", return_1d: 0.016 },
    { name: "Nasdaq 100", ticker: "^NDX", return_1d: 0.026 },
    { name: "Russell 2000", ticker: "^RUT", return_1d: 0.017 },
  ],
  risks: [
    { name: "VIX", ticker: "^VIX", return_1d: -0.112 },
    { name: "US Dollar ETF proxy", ticker: "UUP", return_1d: 0.004 },
    { name: "WTI Crude Oil", ticker: "CL=F", return_1d: -0.007 },
  ],
  sectors: [
    { sector: "Information Technology", sector_display: "정보기술 (Information Technology)", rank: 1, return_1d: 0.031 },
    { sector: "Utilities", sector_display: "유틸리티 (Utilities)", rank: 2, return_1d: -0.004 },
  ],
  themes: [],
  leaders: [],
  macro: [
    { series: "DGS10", value: 4.0, change: -0.06, unit: "%", observation_date: "2026-11-25" },
    { series: "CPIAUCSL", value: 3.1, change: 0.1, unit: "%", observation_date: "2026-10-01" },
  ],
  macroAxes: [{ axis: "물가", status: "재가속", tone: "caution", evidence: "" }],
  todayEvents: [],
  upcomingEvents: [
    { event: "Job Openings and Labor Turnover Survey for October 2026", event_time: "2026-12-01 10:00:00" },
    { event: "Employment Situation for November 2026", event_time: "2026-12-04 08:30:00" },
  ],
  earnings: [
    { report_date: "2026-12-01", symbol: "CRM", market_cap: 2.5e11 },
    { report_date: "2026-12-02", symbol: "MRVL", market_cap: 1.1e11 },
  ],
  news: [],
  newsClusters: [{ topic: "AI·반도체", price_confirmation: "부분 확인: AI 반도체 1일 +4.2%" }],
} as unknown as MarketReportBundle;

const point = (bundle: MarketReportBundle, href: string) => reportSummary(bundle).points.find((item) => item.href === href)?.text ?? "";

describe("핵심 요약", () => {
  it("한 줄마다 해당 섹션의 숫자와 그 섹션으로 가는 링크를 가진다", () => {
    const summary = reportSummary(report);
    expect(summary.headline).toBe("전일 상승 · 지수는 약세, 다수 종목은 상승 추세");
    expect(summary.points.map((item) => item.href)).toEqual(["#day", "#drivers", "#structure", "#leadership", "#macro-axes", "#watch"]);
    expect(point(report, "#day")).toContain("S&P 500 +1.6%, 나스닥100 +2.6%, 러셀2000 +1.7%, VIX −11.2%");
    expect(point(report, "#day")).toContain("정보기술 +3.1%가 가장 강했고 유틸리티 −0.4%가 가장 약했습니다");
    expect(point(report, "#structure")).toContain("나스닥100 고점 대비 −14.4%");
  });

  it("시장일과 날짜가 다른 금리는 당일 원인으로 쓰지 않는다", () => {
    expect(rateIsSameSession(report)).toBe(false);
    const drivers = point(report, "#drivers");
    expect(drivers).toContain("10년물 금리 당일 값 없음(2026-11-25 4.00%)");
    expect(drivers).not.toContain("−0.06%p");
    expect(drivers).toContain("뉴스 1순위: AI·반도체(AI 반도체 1일 +4.2%)");

    const sameDay = { ...report, macro: [{ ...report.macro[0], observation_date: "2026-11-27" }, report.macro[1]] } as MarketReportBundle;
    expect(point(sameDay, "#drivers")).toContain("10년물 금리 4.00%(−0.06%p)");
  });

  it("일정은 미 동부시간 그대로, 실적은 큰 회사부터 보여 주고 대응 원칙에 반영한다", () => {
    const summary = reportSummary(report);
    expect(point(report, "#watch")).toBe("지표 12/01 10:00 구인 보고서(JOLTS), 12/04 08:30 고용보고서(미 동부시간). 실적 CRM(12/01), MRVL(12/02).");
    expect(summary.actions.some((line) => line.startsWith("물가: "))).toBe(true);
    expect(summary.actions).toContain("일정: 12/04 08:30(미 동부시간) 고용보고서 전후로 변동성이 커질 수 있어 신규 매수는 나눠서 합니다.");
    expect(point(report, "#macro-axes")).toContain("CPI 3.10%(10월분, 월간 자료)");
  });

  it("일정은 리포트를 활용하는 미국 거래일부터 보여 주고, 시장일 발표는 지난 일정으로 뺀다", () => {
    // 한국 12/02 리포트: 미국장 12/01을 다루고 미국 12/02 거래에 쓰인다.
    const dec2 = {
      ...report,
      displayDate: "2026-12-02",
      marketDate: "2026-12-01",
      tradeDate: "2026-12-02",
      todayEvents: [{ event: "Job Openings and Labor Turnover Survey for October 2026", event_time: "2026-12-01 10:00:00" }],
      upcomingEvents: [
        { event: "News | GDP by County and Personal Income by County, 2025", event_time: "2026-12-02 08:30:00" },
        { event: "Employment Situation for November 2026", event_time: "2026-12-04 08:30:00" },
      ],
      earnings: [
        { report_date: "2026-12-01", symbol: "OLD", market_cap: 9e11 },
        { report_date: "2026-12-02", symbol: "CRM", market_cap: 2.5e11 },
      ],
    } as unknown as MarketReportBundle;

    expect(scheduleStart(dec2)).toBe("2026-12-02");
    expect(scheduledEvents(dec2).map((row) => row.event_time)).toEqual(["2026-12-02 08:30:00", "2026-12-04 08:30:00"]);
    expect(scheduledEarnings(dec2).map((row) => row.symbol)).toEqual(["CRM"]);
    expect(isTradeDay(dec2, "2026-12-02 08:30:00")).toBe(true);
    expect(isTradeDay(dec2, "2026-12-04")).toBe(false);
    expect(point(dec2, "#watch")).not.toContain("JOLTS");
    expect(point(dec2, "#watch")).toContain("12/02 08:30 지역별 GDP·소득");

    // tradeDate가 없는 이전 리포트는 시장일 다음 날부터.
    expect(scheduleStart({ ...dec2, tradeDate: undefined })).toBe("2026-12-02");
  });

  it("발표명과 시각은 변환 없이 표시용으로만 다듬는다", () => {
    expect(eventLabel("Consumer Price Index for November 2026")).toBe("소비자물가(CPI)");
    expect(eventLabel("Unknown release")).toBe("Unknown release");
    expect(eventLabel("News | GDP by County and Personal Income by County, 2025")).toBe("지역별 GDP·소득");
    expect(eventLabel("Personal Income and Outlays, October 2026")).toBe("개인소득·PCE 물가");
    expect(eventClock("2026-12-04T08:30:00")).toBe("12/04 08:30");
  });
});

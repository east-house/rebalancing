/** Shared trading report fixture (2026-12-04 shape) for the trading tests. */
import type { MarketReportBundle, TradingContext } from "../../api/marketReports";

export const context = (overrides: Partial<TradingContext> = {}): TradingContext => ({
  tradeDate: "2026-12-04",
  stateChange: { current: "조정", riskLevel: "보통", previous1d: "상승 중 눌림", previous5d: "조정", previousRisk1d: "보통", changed1d: true, changed5d: false },
  sectorShifts: [], themeShifts: [], themeMoves: [],
  eventRisks: [
    { kind: "경제지표", time: "08:30", label: "Employment Situation for November 2026", source: "BLS" },
    { kind: "실적", time: "장 마감 후", label: "Broadcom", symbol: "AVGO" },
  ],
  qualityFlags: [],
  ...overrides,
});

export function tradingReport(overrides: Partial<MarketReportBundle> = {}): MarketReportBundle {
  return {
    displayDate: "2026-12-04", marketDate: "2026-12-03", tradeDate: "2026-12-04",
    summary: { state: { state: "조정", risk_level: "보통" }, topSector: null, weakestSector: null, topTheme: null },
    sectors: [
      { sector: "Utilities", sector_display: "유틸리티 (Utilities)", rank: 1 },
      { sector: "Information Technology", sector_display: "정보기술 (Information Technology)", rank: 2 },
      { sector: "Energy", sector_display: "에너지 (Energy)", rank: 9 },
    ],
    themes: [
      { theme: "사이버보안", proxy: "CIBR", proxy_phase: "눌림목", rank: 1, return_20d: 0.05 },
      { theme: "AI 반도체", proxy: "SMH", proxy_phase: "추세 이탈", rank: 8, return_20d: -0.12 },
    ],
    leaders: [
      { scope: "sector", group: "Utilities", group_display: "유틸리티 (Utilities)", name: "American Water Works", ticker: "AWK", chart_phase: "과열", return_20d: 0.04, volume_ratio_20: 0.69 },
      { scope: "sector", group: "Information Technology", group_display: "정보기술 (Information Technology)", name: "Broadcom", ticker: "AVGO", chart_phase: "고점 돌파", return_20d: 0.08, volume_ratio_20: 1.4 },
      { scope: "theme", group: "사이버보안", group_display: "사이버보안", name: "CrowdStrike", ticker: "CRWD", chart_phase: "눌림목", return_20d: 0.11, volume_ratio_20: 2 },
      { scope: "sector", group: "Energy", group_display: "에너지 (Energy)", name: "Exxon", ticker: "XOM", chart_phase: "상승 추세", return_20d: 0.02, volume_ratio_20: 1 },
    ],
    upcomingEvents: [
      { event_time: "2026-12-04 08:30:00", event: "Employment Situation for November 2026", source: "BLS" },
      { event_time: "2026-12-08 08:30:00", event: "Productivity and Costs", source: "BLS" },
    ],
    earnings: [{ report_date: "2026-12-04", symbol: "AVGO", name: "Broadcom", timing: "장 마감 후" }],
    macroAxes: [{ axis: "물가", status: "재가속" }],
    tradingContext: context(),
    ...overrides,
  } as unknown as MarketReportBundle;
}

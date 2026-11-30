import { describe, expect, it } from "vitest";

import type { MarketReportBundle, MarketReportRow } from "../../api/marketReports";
import { candidates, evidence, leadersByRank, posture, rotation, turnSignals } from "./outlookRules";

// 2026-11-20: defensive sectors on top, S&P 500 below both averages, VIX 28.4.
const SECTORS = ["Utilities", "Consumer Staples", "Consumer Discretionary", "Health Care", "Real Estate", "Industrials", "Financials", "Communication Services", "Materials", "Energy", "Information Technology"]
  .map((sector, index): MarketReportRow => ({ sector, sector_display: `${sector}한글 (${sector})`, rank: index + 1 }));

function report(overrides: Partial<MarketReportBundle> = {}): MarketReportBundle {
  return {
    summary: { state: { state: "하락 추세", risk_level: "높음", sp500_ma50_gap: -0.061, sp500_drawdown_52w: -0.082, sp500_return_20d: -0.064, vix: 28.4, breadth_above_ma50: 0.49 } },
    sectors: SECTORS,
    themes: [{ theme: "바이오테크", rank: 1 }, { theme: "방산", rank: 2 }],
    leaders: [
      { scope: "theme", group: "방산", group_display: "방산", company_ticker: "조건 충족 종목 없음", chart_phase: "해당 없음" },
      { scope: "sector", group: "Health Care", group_display: "헬스케어 (Health Care)", company_ticker: "Eli Lilly (LLY)", chart_phase: "상승 추세", ma20_gap: 0.031, risk_note: "20일선 이탈 여부 확인" },
      { scope: "theme", group: "바이오테크", group_display: "바이오테크", company_ticker: "Amgen (AMGN)", chart_phase: "눌림목", ma20_gap: -0.012, risk_note: "50일선 지지 확인" },
      { scope: "sector", group: "Utilities", group_display: "유틸리티 (Utilities)", company_ticker: "Consolidated Edison (ED)", chart_phase: "과열", ma20_gap: 0.081, risk_note: "추격 위험" },
    ],
    macro: [
      { series: "DGS10", value: 5.1, change: -0.02 },
      { series: "CPIAUCSL", value: 4.08, change: 0.06 },
      { series: "BAMLH0A0HYM2", value: 3.43, change: 0.09 },
    ],
    ...overrides,
  } as unknown as MarketReportBundle;
}

describe("오늘의 판단", () => {
  it("gives the downtrend principle and adds position sizing when risk is high", () => {
    expect(posture("하락 추세", "높음")).toMatch(/^지수가 추세를 회복하기 전까지는.*포지션 크기를 작게/);
    expect(posture("상승 확산", "낮음")).not.toMatch(/포지션 크기/);
    expect(posture("알 수 없음", "")).toMatch(/직접 확인/);
  });

  it("reads defensive sectors on top as a risk-off rotation", () => {
    expect(rotation(SECTORS)?.verdict).toBe("방어주 중심의 위험회피형 순환");
    expect(rotation(SECTORS)?.detail).toContain("방어 업종이 4개");
    const riskOn = [...SECTORS].reverse().map((row, index) => ({ ...row, rank: index + 1 }));
    expect(rotation(riskOn)?.verdict).toBe("경기민감·성장주 중심의 위험선호형 순환");
    expect(rotation(SECTORS.slice(0, 4))).toBeNull();
  });

  it("checks the turn signals against the report's own numbers", () => {
    expect(turnSignals(report()).map((signal) => signal.met)).toEqual([false, false, false, false]);
    expect(turnSignals(report())[2].label).toBe("50일선 위 종목 비율 55% 이상");
    const missing = turnSignals(report({ summary: { state: {} }, macro: [] } as unknown as Partial<MarketReportBundle>));
    expect(missing.every((signal) => signal.met === null && signal.current === "자료 없음")).toBe(true);
  });

  it("states the evidence with macro numbers", () => {
    expect(evidence(report())).toEqual([
      { label: "지수", value: "S&P 500 52주 고점 대비 −8.2%, 20일 −6.4%" },
      { label: "금리·물가", value: "10년물 금리 5.10%, CPI 전년비 4.08%" },
      { label: "변동성·신용", value: "VIX 28.4, 하이일드 스프레드 3.43%p" },
    ]);
  });

  it("orders leaders by group rank and lists qualifying leaders of the top three groups", () => {
    expect(leadersByRank(report()).map((row) => row.group)).toEqual(["Utilities", "Health Care", "바이오테크", "방산"]);
    // Health Care is 4th (outside the top 3); 방산 has no qualifying leader.
    expect(candidates(report()).map((row) => row.group)).toEqual(["섹터 1위 · 유틸리티", "테마 1위 · 바이오테크"]);
  });
});

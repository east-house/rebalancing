import { describe, expect, it } from "vitest";

import type { MarketReportBundle, MarketReportRow } from "../../api/marketReports";
import { candidates, evidence, leadersByRank, marketStructure, posture, rotation, turnSignals } from "./outlookRules";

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

  it("reads defensive sectors on top as a risk-off rotation unless breadth is broad", () => {
    expect(rotation(SECTORS)?.verdict).toBe("방어주 중심의 위험회피형 순환");
    // Real estate is rate sensitive, not defensive: utilities, staples and health care make three.
    expect(rotation(SECTORS)?.detail).toBe("상대강도 상위 5개 중 방어 업종이 3개(Utilities한글·Consumer Staples한글·Health Care한글), 경기민감·성장 업종이 1개(Consumer Discretionary한글)입니다. 하위는 Materials한글·Energy한글·Information Technology한글입니다.");
    expect(rotation(SECTORS, 0.633)?.verdict).toBe("방어 업종이 앞서지만 시장 폭은 넓은 구간");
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
      { label: "시장 폭", value: "50일선 위 종목 49.0%" },
      { label: "금리·물가", value: "10년물 금리 5.10%, CPI 전년비 4.08%" },
      { label: "변동성·신용", value: "VIX 28.4, 하이일드 스프레드 3.43%p" },
    ]);
  });

  it("reads the index state together with breadth so a split market is not called weak overall", () => {
    const split = report({ summary: { state: { state: "하락 추세", risk_level: "보통", breadth_above_ma50: 0.633, cap_vs_equal_weight_20d_gap: -0.047 } } } as unknown as Partial<MarketReportBundle>);
    expect(marketStructure(split)).toMatchObject({ headline: "지수는 약세, 다수 종목은 상승 추세" });
    expect(marketStructure(split).detail).toBe("S&P 500 종목의 63.3%가 50일선 위에 있습니다. 대형주 중심 지수(시가총액가중)가 종목 평균(동일가중)보다 20일간 4.7%p 덜 올랐습니다. 대형주가 지수를 끌어내린 조정입니다.");
    expect(marketStructure(split).actions).toHaveLength(2); // rendered as "지수 기준" / "종목 기준" tags
    expect(marketStructure(split).actions[0]).toMatch(/^지수: 지수가 추세를 회복하기 전까지는/);
    expect(marketStructure(split).actions[1]).toMatch(/^종목: .*시장 전체의 하락으로 보지 않고/);
    expect(marketStructure(report()).headline).toBe("지수는 약세, 종목 참여는 절반 수준"); // 49% breadth
    const narrowUp = report({ summary: { state: { state: "상승 추세", breadth_above_ma50: 0.4, cap_vs_equal_weight_20d_gap: 0.03 } } } as unknown as Partial<MarketReportBundle>);
    expect(marketStructure(narrowUp).headline).toBe("지수는 강세, 함께 오르는 종목은 소수");
    const broadDown = report({ summary: { state: { state: "하락 추세", breadth_above_ma50: 0.3 } } } as unknown as Partial<MarketReportBundle>);
    expect(marketStructure(broadDown).headline).toBe("지수와 다수 종목 모두 약세");
    expect(marketStructure(report({ summary: { state: {} } } as unknown as Partial<MarketReportBundle>)).headline).toBe("시장 국면 자료 없음");
  });

  it("orders leaders by group rank and takes watch candidates from the top three sectors only", () => {
    expect(leadersByRank(report()).map((row) => row.group)).toEqual(["Utilities", "Health Care", "바이오테크", "방산"]);
    // Health Care is 4th (outside the top 3); theme leaders never become separate candidates.
    expect(candidates(report()).map((row) => row.group)).toEqual(["1위 · 유틸리티"]);
    expect(candidates(report())[0].themes).toEqual([]);
  });

  it("attaches the themes a sector leader belongs to", () => {
    const leaders = [{ scope: "sector", group: "Utilities", group_display: "유틸리티 (Utilities)", ticker: "VST", company_ticker: "Vistra (VST)", chart_phase: "상승 추세" }];
    const themes = [{ theme: "원전·전력망", rank: 5 }, { theme: "바이오테크", rank: 1 }];
    const [row] = candidates(report({ leaders, themes } as unknown as Partial<MarketReportBundle>));
    expect(row.themes).toEqual(["원전·전력망 5위 구성 종목"]);
  });
});

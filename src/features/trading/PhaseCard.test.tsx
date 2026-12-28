import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { MarketPhase } from "../../api/marketReports";
import { swingPlan } from "../swing-account/swingPlan";
import EnvironmentCard, { PhaseLine } from "./PhaseCard";
import TargetsCard from "./TargetsCard";
import { tradingReport } from "./tradingFixture";

const phase = (overrides: Partial<MarketPhase> = {}): MarketPhase => ({
  version: 1, marketDate: "2026-12-03", phase: "추세 상승", rawPhase: "추세 상승", age: 5, confirmSessions: 3,
  inputs: { gap50: 0.04, gap200: 0.1, drawdown: -0.01, vix: 14.2 }, sizeMultiplier: null, exits: "trail", fearWaitSessions: 3,
  candidates: [{ ticker: "XLK", name: "정보기술 ETF", kind: "ETF", setup: "모멘텀", reference: 100, stop: 96, stopBasis: "ATR 2배",
    atr: 2, target1: 104, target2: 108, mddTarget: null }],
  excluded: [], universe: ["XLK"], history: [], ...overrides,
});

function renderBoth(marketPhase: MarketPhase, boost = 1) {
  const report = tradingReport({ marketPhase });
  const plan = swingPlan(report);
  render(<><EnvironmentCard report={report} plan={plan} boost={boost} /><TargetsCard report={report} plan={plan} account={undefined} /></>);
}

describe("① 현재 환경 · ② 매매 대상", () => {
  it("shows the phase, its age, the size the account buys at and the trend ETFs sold by trailing exit", () => {
    renderBoth(phase(), 1.5);
    expect(screen.getByText("5거래일째")).toBeTruthy();
    // 추세 상승 keeps the report's size (조정 → ×0.5), times the account's ×1.5 boost.
    expect(screen.getByText("초기 자금의 1/5 × ×0.75")).toBeTruthy();
    expect(screen.getByText(/시장 상태 '조정'의 진입 규모 ×0.5 · 계좌 비중 확대 ×1.5/)).toBeTruthy();
    expect(screen.getByText(/2차 목표 없음/)).toBeTruthy();
    expect(screen.getByText("XLK")).toBeTruthy();
    expect(screen.getByText("추적 매도")).toBeTruthy();
  });

  it("says the fear phase waits its first days and names a pending switch", () => {
    renderBoth(phase({ phase: "하락·공포", rawPhase: "보합", age: 2, sizeMultiplier: 1.33, exits: "default", candidates: [] }));
    expect(screen.getByText(/2일째로, 3일째까지는 사지 않습니다/)).toBeTruthy();
    expect(screen.getByText(/당일 판정은 '보합'/)).toBeTruthy();
    expect(screen.getByText(/하락·공포 국면 규모 ×1.33/)).toBeTruthy();
  });

  it("uses the report's priority candidates in 하락·완만 and names the strong ones left out", () => {
    renderBoth(phase({ phase: "하락·완만", rawPhase: "하락·완만", sizeMultiplier: 0.5, exits: "default", candidates: [], excluded: ["NVDA"] }));
    expect(screen.getByText(/이미 강해서 뺀 종목: NVDA/)).toBeTruthy();
    expect(screen.getByText("초기 자금의 1/5 × ×0.5")).toBeTruthy();
  });

  it("switches to the sector ETFs on a 하락·완만 rebound day", () => {
    const rebound = { on: true, breadth: 0.45, breadthChange: 0.22, dollarBelowAvg: false };
    renderBoth(phase({ phase: "하락·완만", rawPhase: "하락·완만", sizeMultiplier: 0.5, exits: "default", rebound }));
    expect(screen.getByText(/반등 신호 켜짐 · 20일선 위 종목 45% \(10거래일 변화 \+22%p\) · 달러\(UUP\) 20일 평균 위/)).toBeTruthy();
    expect(screen.getByText(/반등 신호가 켜져, 섹터 ETF/)).toBeTruthy();
    expect(screen.getByText("XLK")).toBeTruthy();
  });

  it("switches to gold, dollar and utilities on a warning day", () => {
    const warning = { on: true, quiet: true, quietBy: ["고점 근처"], signs: { smallCap: true, gold: false, calm: true },
      smallCapChange: -0.021, goldChange: 0.01, calmSessions: 60 };
    const safe = { ticker: "GLD", name: "금 ETF", kind: "ETF" as const, setup: "경고일 방어", reference: 300, stop: 290, stopBasis: "ATR 2배",
      atr: 5, target1: 310, target2: 320, mddTarget: null };
    renderBoth(phase({ version: 3, warning, candidates: [safe] }));
    expect(screen.getByText(/경고 켜짐 · 조용한 날 예\(고점 근처\) · 신호 2개\(소형주 약세, 오래된 평온\)/)).toBeTruthy();
    expect(screen.getByText(/경고일이라 추세 상승 국면 후보 대신 방어 ETF/)).toBeTruthy();
    expect(screen.getByText("GLD")).toBeTruthy();
  });

  it("explains a report without a phase, and the market report line renders nothing then", () => {
    const report = tradingReport();
    render(<EnvironmentCard report={report} plan={swingPlan(report)} boost={1} />);
    expect(screen.getByText(/4국면 판정이 없습니다/)).toBeTruthy();
    const { container } = render(<PhaseLine report={report} />);
    expect(container.innerHTML).toBe("");
  });
});

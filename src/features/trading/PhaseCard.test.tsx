import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { MarketPhase } from "../../api/marketReports";
import PhaseCard, { PhaseLine } from "./PhaseCard";
import { tradingReport } from "./tradingFixture";

const phase = (overrides: Partial<MarketPhase> = {}): MarketPhase => ({
  version: 1, marketDate: "2026-12-03", phase: "추세 상승", rawPhase: "추세 상승", age: 5, confirmSessions: 3,
  inputs: { gap50: 0.04, gap200: 0.1, drawdown: -0.01, vix: 14.2 }, sizeMultiplier: null, exits: "trail", fearWaitSessions: 3,
  candidates: [{ ticker: "XLK", name: "정보기술 ETF", kind: "ETF", setup: "모멘텀", reference: 100, stop: 96, stopBasis: "ATR 2배",
    atr: 2, target1: 104, target2: 108, mddTarget: null }],
  excluded: [], universe: ["XLK"], history: [], ...overrides,
});

describe("스윙 4국면 카드", () => {
  it("shows the phase, its age, size, exit rule and ETF list", () => {
    render(<PhaseCard report={tradingReport({ marketPhase: phase() })} />);
    expect(screen.getByText("스윙 4국면")).toBeTruthy();
    expect(screen.getByText("5거래일째")).toBeTruthy();
    expect(screen.getByText("매매 리포트의 진입 규모")).toBeTruthy();
    expect(screen.getByText("XLK")).toBeTruthy();
    expect(screen.getByText(/2차 목표 없음/)).toBeTruthy();
  });

  it("says the fear phase waits its first days and names a pending switch", () => {
    render(<PhaseCard report={tradingReport({ marketPhase: phase({ phase: "하락·공포", rawPhase: "보합", age: 2, sizeMultiplier: 1.33, exits: "default", candidates: [] }) })} />);
    expect(screen.getByText(/3일째까지는 신규 매수 조건이 없습니다/)).toBeTruthy();
    expect(screen.getByText(/당일 판정은 '보합'/)).toBeTruthy();
    expect(screen.getByText("평소의 ×1.33")).toBeTruthy();
  });

  it("lists the strong candidates left out in 하락·완만 and renders nothing without a phase", () => {
    render(<PhaseCard report={tradingReport({ marketPhase: phase({ phase: "하락·완만", rawPhase: "하락·완만", sizeMultiplier: 0.5, exits: "default", candidates: [], excluded: ["NVDA"] }) })} />);
    expect(screen.getByText(/빠지는 후보: NVDA/)).toBeTruthy();
    const { container } = render(<PhaseLine report={tradingReport()} />);
    expect(container.innerHTML).toBe("");
  });
});

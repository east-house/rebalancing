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

  it("shows the rebound signal in 하락·완만 and, when it is on, the sector ETFs bought instead", () => {
    const rebound = { on: true, breadth: 0.45, breadthChange: 0.22, dollarBelowAvg: false };
    render(<PhaseCard report={tradingReport({ marketPhase: phase({ phase: "하락·완만", rawPhase: "하락·완만", sizeMultiplier: 0.5, exits: "default", rebound }) })} />);
    expect(screen.getByText(/반등 신호 켜짐 · 20일선 위 종목 45% \(10거래일 변화 \+22%p\) · 달러\(UUP\) 20일 평균 위/)).toBeTruthy();
    expect(screen.getByText(/리포트 후보 대신 아래 섹터 ETF/)).toBeTruthy();
    expect(screen.getByText("XLK")).toBeTruthy();
  });

  it("keeps the report candidates when the 하락·완만 rebound signal is off", () => {
    const rebound = { on: false, breadth: 0.3, breadthChange: -0.05, dollarBelowAvg: null };
    render(<PhaseCard report={tradingReport({ marketPhase: phase({ phase: "하락·완만", rawPhase: "하락·완만", sizeMultiplier: 0.5, exits: "default", candidates: [], rebound }) })} />);
    expect(screen.getByText(/반등 신호 꺼짐 · 20일선 위 종목 30% \(10거래일 변화 −5%p\) · 달러\(UUP\) 확인 불가/)).toBeTruthy();
    expect(screen.getByText(/우선 후보를 평소 절반 규모로/)).toBeTruthy();
  });

  it("shows the warning and, when it is on, the gold, dollar and utilities ETFs bought instead", () => {
    const warning = { on: true, quiet: true, quietBy: ["고점 근처"], signs: { smallCap: true, gold: false, calm: true },
      smallCapChange: -0.021, goldChange: 0.01, calmSessions: 60 };
    const safe = { ticker: "GLD", name: "금 ETF", kind: "ETF" as const, setup: "경고일 방어", reference: 300, stop: 290, stopBasis: "ATR 2배",
      atr: 5, target1: 310, target2: 320, mddTarget: null };
    render(<PhaseCard report={tradingReport({ marketPhase: phase({ version: 3, warning, candidates: [safe] }) })} />);
    expect(screen.getByText(/경고 켜짐 · 조용한 날 예\(고점 근처\) · 신호 2개\(소형주 약세, 오래된 평온\)/)).toBeTruthy();
    expect(screen.getByText(/국면 후보 대신 아래 방어 ETF를 매매 리포트의 진입 규모로/)).toBeTruthy();
    expect(screen.getByText("GLD")).toBeTruthy();
    expect(screen.getByText(/금\(GLD\)·달러\(UUP\)·유틸리티\(XLU\) ETF를 국면 규모로 봅니다/)).toBeTruthy();
  });

  it("keeps the phase's own ETFs when the warning is off", () => {
    const warning = { on: false, quiet: false, quietBy: [], signs: { smallCap: false, gold: true, calm: false },
      smallCapChange: 0.01, goldChange: 0.05, calmSessions: 3 };
    render(<PhaseCard report={tradingReport({ marketPhase: phase({ version: 3, warning }) })} />);
    expect(screen.getByText(/경고 꺼짐 · 조용한 날 아니오 · 신호 1개\(금 상승\)/)).toBeTruthy();
    expect(screen.getByText("XLK")).toBeTruthy();
  });
});

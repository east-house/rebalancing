import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { CandleBar } from "../../api/marketReports";
import CandleChart from "./CandleChart";
import { maxDrawdown } from "./tradingRules";

const bars: CandleBar[] = [["2026-12-02", 100, 104, 99, 103], ["2026-12-03", 103, 104, 97, 98]];

describe("캔들 차트", () => {
  it("draws one candle per bar and the stop as a dashed line", () => {
    render(<CandleChart ticker="AAA" bars={bars} stop={95} stopLabel="50일선" />);

    const candles = screen.getAllByTestId("candle");
    expect(candles).toHaveLength(2);
    expect(candles[0].getAttribute("stroke")).toBe("var(--color-up)");
    expect(candles[1].getAttribute("stroke")).toBe("var(--color-down)");
    expect(screen.getByTestId("stop-line")).toBeTruthy();
    expect(screen.getByText(/빨간 점선: 손절 기준 95\.00 \(50일선\)/)).toBeTruthy();
  });

  it("draws the take-profit points and states the period's maximum drawdown", () => {
    render(<CandleChart ticker="AAA" bars={bars} stop={95} targets={[{ price: 110, label: "1차 익절" }, { price: 120, label: "2차 익절" }]} />);

    expect(screen.getAllByTestId("target-line")).toHaveLength(2);
    expect(screen.getByText(/초록 점선: 익절 예상 1차 익절 110\.00, 2차 익절 120\.00/)).toBeTruthy();
    // Closes 103 → 98: −4.9% from the peak.
    expect(screen.getByText(/최대 낙폭\(MDD\) −4\.9%/)).toBeTruthy();
    expect(maxDrawdown(bars)).toBeCloseTo(98 / 103 - 1);
  });

  it("draws only the candles when the setup has no stop", () => {
    render(<CandleChart ticker="AAA" bars={bars} stop={null} />);

    expect(screen.queryByTestId("stop-line")).toBeNull();
    expect(screen.getByText(/손절 기준이 없어 캔들만 표시합니다/)).toBeTruthy();
  });
});

import { describe, expect, it } from "vitest";

import { dcaSchedule, dividendSchedule, fxReturn } from "./calculators";

describe("calculators", () => {
  it("accumulates monthly contributions without growth", () => {
    const rows = dcaSchedule({ initial: 1000, monthly: 100, years: 2, annualReturn: 0 });
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ year: 2, principal: 3400, value: 3400, gain: 0 });
  });

  it("compounds monthly at the equivalent annual rate", () => {
    const [row] = dcaSchedule({ initial: 1200, monthly: 0, years: 1, annualReturn: 0.1 });
    expect(row.value).toBeCloseTo(1320, 6);
  });

  it("pays after-tax dividends and reinvests them", () => {
    const plain = dividendSchedule({ investment: 10000, yieldRate: 0.04, dividendGrowth: 0, priceGrowth: 0, taxRate: 0.15, years: 2, reinvest: false });
    expect(plain[0]).toMatchObject({ grossDividend: 400, netDividend: 340 });
    expect(plain[1].cumulativeNet).toBeCloseTo(680, 6);
    const reinvested = dividendSchedule({ investment: 10000, yieldRate: 0.04, dividendGrowth: 0, priceGrowth: 0, taxRate: 0.15, years: 2, reinvest: true });
    expect(reinvested[1].grossDividend).toBeCloseTo(10340 * 0.04, 6);
    expect(reinvested[1].value).toBeCloseTo(10340 + 10340 * 0.04 * 0.85, 6);
  });

  it("splits the KRW profit into price and exchange-rate effects", () => {
    const result = fxReturn({ buyPrice: 100, currentPrice: 110, quantity: 10, buyRate: 1400, currentRate: 1330 })!;
    expect(result.stockReturn).toBeCloseTo(0.1, 9);
    expect(result.fxReturn).toBeCloseTo(-0.05, 9);
    expect(result.krwReturn).toBeCloseTo(1.1 * 0.95 - 1, 9);
    expect(result.priceEffectKrw + result.fxEffectKrw).toBeCloseTo(result.profitKrw, 6);
    expect(fxReturn({ buyPrice: 0, currentPrice: 1, quantity: 1, buyRate: 1, currentRate: 1 })).toBeNull();
  });
});

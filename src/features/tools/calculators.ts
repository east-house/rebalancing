/** Pure calculator functions for /tools/*. No dates involved: periods are counted in months/years. */

export interface DcaInput { initial: number; monthly: number; years: number; annualReturn: number }
export interface DcaYear { year: number; principal: number; value: number; gain: number }

/** Monthly contributions at the start of each month, compounded monthly at the equivalent of the annual rate. */
export function dcaSchedule({ initial, monthly, years, annualReturn }: DcaInput): DcaYear[] {
  const months = Math.max(0, Math.round(years * 12));
  const rate = Math.pow(1 + annualReturn, 1 / 12) - 1;
  let value = Math.max(0, initial), principal = Math.max(0, initial);
  const rows: DcaYear[] = [];
  for (let month = 1; month <= months; month++) {
    value = (value + monthly) * (1 + rate);
    principal += monthly;
    if (month % 12 === 0 || month === months) rows.push({ year: Math.ceil(month / 12), principal, value, gain: value - principal });
  }
  return rows;
}

export interface DividendInput {
  investment: number; yieldRate: number; dividendGrowth: number; priceGrowth: number;
  taxRate: number; years: number; reinvest: boolean;
}
export interface DividendYear { year: number; grossDividend: number; netDividend: number; cumulativeNet: number; value: number; yieldOnCost: number }

/**
 * Starts with `investment` at a price of 1. Dividend per share starts at the initial yield and grows
 * yearly; the price grows yearly. Dividends are paid once at each year end on the shares held, after
 * withholding; with reinvestment the net dividend buys shares at that year's price.
 */
export function dividendSchedule({ investment, yieldRate, dividendGrowth, priceGrowth, taxRate, years, reinvest }: DividendInput): DividendYear[] {
  let shares = Math.max(0, investment), cumulativeNet = 0;
  const rows: DividendYear[] = [];
  for (let year = 1; year <= Math.max(0, Math.round(years)); year++) {
    const price = Math.pow(1 + priceGrowth, year);
    const perShare = yieldRate * Math.pow(1 + dividendGrowth, year - 1);
    const grossDividend = shares * perShare;
    const netDividend = grossDividend * (1 - taxRate);
    cumulativeNet += netDividend;
    if (reinvest) shares += netDividend / price;
    rows.push({ year, grossDividend, netDividend, cumulativeNet, value: shares * price, yieldOnCost: investment > 0 ? grossDividend / investment : 0 });
  }
  return rows;
}

export interface FxInput { buyPrice: number; currentPrice: number; quantity: number; buyRate: number; currentRate: number }
export interface FxResult {
  costKrw: number; valueKrw: number; profitKrw: number;
  stockReturn: number; fxReturn: number; krwReturn: number;
  /** Part of the KRW profit from the price move (valued at the purchase rate). */
  priceEffectKrw: number;
  /** Part of the KRW profit from the exchange-rate move (on the current USD value). */
  fxEffectKrw: number;
}

export function fxReturn({ buyPrice, currentPrice, quantity, buyRate, currentRate }: FxInput): FxResult | null {
  if (!(buyPrice > 0 && currentPrice >= 0 && quantity > 0 && buyRate > 0 && currentRate > 0)) return null;
  const costKrw = buyPrice * quantity * buyRate, valueKrw = currentPrice * quantity * currentRate;
  return {
    costKrw, valueKrw, profitKrw: valueKrw - costKrw,
    stockReturn: currentPrice / buyPrice - 1, fxReturn: currentRate / buyRate - 1, krwReturn: valueKrw / costKrw - 1,
    priceEffectKrw: (currentPrice - buyPrice) * quantity * buyRate,
    fxEffectKrw: currentPrice * quantity * (currentRate - buyRate),
  };
}

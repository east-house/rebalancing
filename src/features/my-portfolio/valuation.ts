/**
 * Values the reader's holdings with the site's latest closes (/api/market-data/latest): price and
 * value in the holding's own currency, value in KRW at the payload's USD/KRW close, profit and
 * weight. A holding the site has no quote for uses the price the reader typed, or is left unvalued.
 */
import { quotesForPolicy, type MarketDataPayload } from "../../api/marketData";
import { currencyOf, type Holding, type Market } from "./holdings";

export interface ValuedHolding {
  holding: Holding;
  name: string;
  currency: "USD" | "KRW";
  /** Native price and where it came from; null when neither a quote nor a manual price exists. */
  price: number | null;
  priceSource: "시세" | "직접 입력" | null;
  priceDate: string | null;
  cost: number;
  value: number | null;
  pnl: number | null;
  returnRate: number | null;
  valueKrw: number | null;
  weight: number | null;
}

export interface Valuation {
  rows: ValuedHolding[];
  totalKrw: number;
  cashKrw: number;
  equityShare: number | null;
  usdKrw: number | null;
  fxDate: string | null;
  unvalued: number;
}

const key = (market: Market, ticker: string) => `${market}:${ticker}`;

export function valuePortfolio(holdings: readonly Holding[], payload: MarketDataPayload | null, cashKrw = 0): Valuation {
  const quotes = new Map((payload ? quotesForPolicy(payload, "today") : []).flatMap((quote) => (quote.country ? [[key(quote.country, quote.ticker), quote] as const] : [])));
  const names = new Map((payload?.quotes ?? []).map((quote) => [key(quote.country, quote.ticker), quote.name]));
  const fx = payload?.fx.usdKrw.closes.at(-1) ?? null;
  const rows = holdings.map((holding): ValuedHolding => {
    const currency = currencyOf(holding.market);
    const quote = quotes.get(key(holding.market, holding.ticker));
    const [price, priceSource, priceDate] = quote
      ? [quote.nativeClose ?? quote.close, "시세" as const, quote.asOf]
      : holding.manualPrice ? [holding.manualPrice, "직접 입력" as const, null] : [null, null, null];
    const cost = holding.shares * holding.avgCost;
    const value = price === null ? null : holding.shares * price;
    const rate = currency === "USD" ? (quote?.fxRate ?? fx?.close ?? null) : 1;
    return {
      holding, name: names.get(key(holding.market, holding.ticker)) ?? holding.ticker, currency,
      price, priceSource, priceDate, cost, value,
      pnl: value === null ? null : value - cost,
      returnRate: value === null ? null : value / cost - 1,
      valueKrw: value === null || rate === null ? null : value * rate,
      weight: null,
    };
  });
  const totalKrw = rows.reduce((sum, row) => sum + (row.valueKrw ?? 0), 0);
  const withWeights = rows.map((row) => ({ ...row, weight: row.valueKrw !== null && totalKrw > 0 ? row.valueKrw / totalKrw : null }));
  const cash = Math.max(0, cashKrw);
  return {
    rows: withWeights,
    totalKrw,
    cashKrw: cash,
    equityShare: totalKrw + cash > 0 ? totalKrw / (totalKrw + cash) : null,
    usdKrw: fx?.close ?? null,
    fxDate: fx?.date ?? null,
    unvalued: rows.filter((row) => row.valueKrw === null).length,
  };
}

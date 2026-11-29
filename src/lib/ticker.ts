/**
 * The report pipeline collects prices from Yahoo, whose symbols differ from the ones brokerage
 * apps use (^GSPC, CL=F, BRK-B). Everything the site shows or links uses the common symbol.
 */
const COMMON_SYMBOLS: Record<string, string> = {
  "^GSPC": "SPX",
  "^NDX": "NDX",
  "^DJI": "DJI",
  "^RUT": "RUT",
  "^VIX": "VIX",
  // CL is also Colgate-Palmolive, an S&P 500 stock, so WTI crude uses its common name.
  "CL=F": "WTI",
  "GC=F": "GC",
};

const INDEX_SYMBOLS = new Set(Object.entries(COMMON_SYMBOLS).filter(([provider]) => provider.startsWith("^")).map(([, common]) => common));

export function standardTicker(raw: string): string {
  const symbol = raw.trim().toUpperCase();
  if (COMMON_SYMBOLS[symbol]) return COMMON_SYMBOLS[symbol];
  // Share classes: Yahoo writes BRK-B, US brokers write BRK.B.
  return /^[A-Z]{1,5}-[A-Z]$/.test(symbol) ? symbol.replace("-", ".") : symbol;
}

/** True for index symbols in either form (^GSPC or SPX). */
export function isIndexSymbol(raw: string): boolean {
  const symbol = raw.trim().toUpperCase();
  return symbol.startsWith("^") || INDEX_SYMBOLS.has(symbol);
}

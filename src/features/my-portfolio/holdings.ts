/**
 * The reader's own holdings: validation, browser storage and CSV import/export. Holdings stay in
 * this browser's localStorage only; nothing here sends them anywhere.
 */
import { parseHistory, type DailySnapshot, type PortfolioEvent } from "./history";

export type Market = "US" | "KR";

export interface Holding {
  ticker: string;
  market: Market;
  shares: number;
  /** Average cost in the holding's own currency (USD for US, KRW for KR). */
  avgCost: number;
  /** YYYY-MM-DD as the reader typed it; optional. */
  boughtAt?: string;
  note?: string;
  /** Price the reader enters when the site has no quote for the ticker. */
  manualPrice?: number;
}

export interface PortfolioState {
  version: 1;
  holdings: Holding[];
  /** Cash in KRW; optional, used for the stock share check. */
  cashKrw: number;
  /** Change history (history.ts): the reader's actions and one valuation per price date. */
  events: PortfolioEvent[];
  snapshots: DailySnapshot[];
}

export const STORAGE_KEY = "tm.my_portfolio.v1";
export const EMPTY_STATE: PortfolioState = { version: 1, holdings: [], cashKrw: 0, events: [], snapshots: [] };
export const CSV_HEADER = ["ticker", "market", "shares", "avg_cost", "bought_at", "note"] as const;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const US_TICKER = /^[A-Z][A-Z0-9.\-]{0,9}$/;
const KR_TICKER = /^[0-9A-Z]{6}$/;
const MAX_NOTE = 80;

export const currencyOf = (market: Market): "USD" | "KRW" => (market === "US" ? "USD" : "KRW");

/** Six characters with a digit (005930, 0070X0) are Korean listings; everything else is US. */
export function marketOf(ticker: string): Market {
  return KR_TICKER.test(ticker) && /\d/.test(ticker) ? "KR" : "US";
}

export type HoldingInput = { ticker: string; market?: string; shares: string | number; avgCost: string | number; boughtAt?: string; note?: string };

/** A validated holding, or the reason the input cannot be one. */
export function parseHolding(input: HoldingInput): { holding: Holding } | { error: string } {
  const ticker = String(input.ticker ?? "").trim().toUpperCase();
  if (!ticker) return { error: "티커가 비어 있습니다." };
  const market = (String(input.market ?? "").trim().toUpperCase() || marketOf(ticker)) as Market;
  if (market !== "US" && market !== "KR") return { error: `시장은 US 또는 KR이어야 합니다: ${input.market}` };
  if (!(market === "US" ? US_TICKER : KR_TICKER).test(ticker)) return { error: `${market} 티커 형식이 아닙니다: ${ticker}` };
  const shares = Number(String(input.shares).replace(/,/g, ""));
  if (!Number.isFinite(shares) || shares <= 0) return { error: `수량은 0보다 커야 합니다: ${input.shares}` };
  const avgCost = Number(String(input.avgCost).replace(/,/g, ""));
  if (!Number.isFinite(avgCost) || avgCost <= 0) return { error: `평균단가는 0보다 커야 합니다: ${input.avgCost}` };
  const boughtAt = String(input.boughtAt ?? "").trim() || undefined;
  if (boughtAt && !DATE.test(boughtAt)) return { error: `매수일은 YYYY-MM-DD 형식이어야 합니다: ${boughtAt}` };
  const note = String(input.note ?? "").trim().slice(0, MAX_NOTE) || undefined;
  return { holding: { ticker, market, shares, avgCost, ...(boughtAt ? { boughtAt } : {}), ...(note ? { note } : {}) } };
}

/** The same ticker twice merges into one position at the weighted average cost. */
export function addHolding(holdings: readonly Holding[], next: Holding): Holding[] {
  const existing = holdings.find((item) => item.ticker === next.ticker && item.market === next.market);
  if (!existing) return [...holdings, next];
  const shares = existing.shares + next.shares;
  const avgCost = (existing.shares * existing.avgCost + next.shares * next.avgCost) / shares;
  return holdings.map((item) => (item === existing ? { ...existing, shares, avgCost } : item));
}

export function removeHolding(holdings: readonly Holding[], ticker: string, market: Market): Holding[] {
  return holdings.filter((item) => !(item.ticker === ticker && item.market === market));
}

export function setManualPrice(holdings: readonly Holding[], ticker: string, market: Market, price: number | undefined): Holding[] {
  return holdings.map((item) => {
    if (item.ticker !== ticker || item.market !== market) return item;
    const { manualPrice: _drop, ...rest } = item; // eslint-disable-line @typescript-eslint/no-unused-vars
    return price !== undefined && Number.isFinite(price) && price > 0 ? { ...rest, manualPrice: price } : rest;
  });
}

/** Stored state, or the empty state when storage is unavailable or holds something else. */
export function loadState(storage: Pick<Storage, "getItem"> | null | undefined): PortfolioState {
  try {
    const raw = JSON.parse(storage?.getItem(STORAGE_KEY) ?? "null") as Partial<PortfolioState> | null;
    if (!raw || raw.version !== 1 || !Array.isArray(raw.holdings)) return EMPTY_STATE;
    const holdings = raw.holdings.flatMap((item): Holding[] => {
      const parsed = parseHolding(item as unknown as HoldingInput);
      if (!("holding" in parsed)) return [];
      const manual = Number(item.manualPrice);
      return [Number.isFinite(manual) && manual > 0 ? { ...parsed.holding, manualPrice: manual } : parsed.holding];
    });
    const cash = Number(raw.cashKrw);
    return { version: 1, holdings, cashKrw: Number.isFinite(cash) && cash > 0 ? cash : 0, ...parseHistory(raw) };
  } catch {
    return EMPTY_STATE;
  }
}

export function saveState(state: PortfolioState, storage: Pick<Storage, "setItem"> | null | undefined): boolean {
  if (!storage) return false;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

/** One CSV line into cells; quoted cells may hold commas and doubled quotes. */
function cells(line: string): string[] {
  const out: string[] = [];
  let current = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quoted) {
      if (char === '"' && line[index + 1] === '"') { current += '"'; index += 1; }
      else if (char === '"') quoted = false;
      else current += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") { out.push(current); current = ""; }
    else current += char;
  }
  out.push(current);
  return out.map((cell) => cell.trim());
}

export interface CsvResult { holdings: Holding[]; errors: Array<{ line: number; reason: string }> }

/**
 * Rows of `ticker,market,shares,avg_cost,bought_at,note` (header required, columns in any order;
 * market may be blank). Bad rows are reported with their line number and skipped, never guessed.
 */
export function parseCsv(text: string): CsvResult {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/);
  const header = cells(lines[0] ?? "").map((cell) => cell.toLowerCase());
  const column = (name: string) => header.indexOf(name);
  const missing = ["ticker", "shares", "avg_cost"].filter((name) => column(name) < 0);
  if (missing.length) return { holdings: [], errors: [{ line: 1, reason: `필수 열이 없습니다: ${missing.join(", ")}` }] };
  let holdings: Holding[] = [];
  const errors: CsvResult["errors"] = [];
  lines.slice(1).forEach((line, offset) => {
    if (!line.trim()) return;
    const row = cells(line);
    const at = (name: string) => (column(name) >= 0 ? row[column(name)] ?? "" : "");
    const parsed = parseHolding({ ticker: at("ticker"), market: at("market"), shares: at("shares"), avgCost: at("avg_cost"), boughtAt: at("bought_at"), note: at("note") });
    if ("holding" in parsed) holdings = addHolding(holdings, parsed.holding);
    else errors.push({ line: offset + 2, reason: parsed.error });
  });
  return { holdings, errors };
}

const csvCell = (value: string | number | undefined) => {
  const text = value === undefined ? "" : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export function toCsv(holdings: readonly Holding[]): string {
  const rows = holdings.map((item) => [item.ticker, item.market, item.shares, item.avgCost, item.boughtAt, item.note].map(csvCell).join(","));
  return [CSV_HEADER.join(","), ...rows].join("\n") + "\n";
}

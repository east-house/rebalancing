/**
 * Change history of the reader's own portfolio, kept beside the holdings in this browser:
 * - events: what the reader did (added, merged, removed, typed a price, changed cash, imported CSV),
 *   stamped with the browser's own clock at the moment of the action;
 * - snapshots: one valuation per price date (the latest close date in the site's market data), so
 *   day-to-day changes in value, holdings and trends can be compared. A later visit on the same
 *   price date replaces that day's snapshot. No dates are converted.
 */
import type { Market } from "./holdings";
import type { Trend } from "./checks";

export const MAX_EVENTS = 200;
export const MAX_SNAPSHOTS = 180;

export type EventKind = "추가" | "합산" | "삭제" | "가격 입력" | "현금" | "CSV 가져오기";

export interface PortfolioEvent {
  /** ISO timestamp from the browser clock when the reader acted. */
  at: string;
  kind: EventKind;
  ticker?: string;
  detail: string;
}

export interface SnapshotHolding { ticker: string; market: Market; shares: number; valueKrw: number | null; trend: Trend }

export interface DailySnapshot {
  /** The price date of the closes used (YYYY-MM-DD as the market data states it). */
  date: string;
  totalKrw: number;
  cashKrw: number;
  holdings: SnapshotHolding[];
}

export function addEvent(events: readonly PortfolioEvent[], event: PortfolioEvent): PortfolioEvent[] {
  return [event, ...events].slice(0, MAX_EVENTS);
}

/** Newest price date first; the same date is replaced, never duplicated. */
export function recordSnapshot(snapshots: readonly DailySnapshot[], snapshot: DailySnapshot): DailySnapshot[] {
  return [snapshot, ...snapshots.filter((item) => item.date !== snapshot.date)]
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, MAX_SNAPSHOTS);
}

export function sameSnapshot(a: DailySnapshot | undefined, b: DailySnapshot): boolean {
  return Boolean(a) && JSON.stringify(a) === JSON.stringify(b);
}

const key = (item: SnapshotHolding) => `${item.market}:${item.ticker}`;

/** What changed from one price date to the next: holdings in and out, share counts, trends, cash. */
export function snapshotChanges(previous: DailySnapshot | undefined, current: DailySnapshot): string[] {
  if (!previous) return ["첫 기록"];
  const before = new Map(previous.holdings.map((item) => [key(item), item]));
  const after = new Map(current.holdings.map((item) => [key(item), item]));
  const changes: string[] = [];
  for (const item of current.holdings) {
    const old = before.get(key(item));
    if (!old) changes.push(`편입 ${item.ticker}`);
    else {
      if (old.shares !== item.shares) changes.push(`${item.ticker} 수량 ${old.shares}→${item.shares}`);
      if (old.trend !== item.trend && old.trend !== "자료 부족" && item.trend !== "자료 부족") changes.push(`${item.ticker} 추세 ${old.trend}→${item.trend}`);
    }
  }
  for (const item of previous.holdings) if (!after.has(key(item))) changes.push(`편출 ${item.ticker}`);
  if (previous.cashKrw !== current.cashKrw) changes.push("현금 변경");
  return changes.length ? changes : ["구성 변화 없음"];
}

/** Parses stored history, dropping anything malformed. */
export function parseHistory(raw: { events?: unknown; snapshots?: unknown }): { events: PortfolioEvent[]; snapshots: DailySnapshot[] } {
  const events = Array.isArray(raw.events)
    ? raw.events.filter((item): item is PortfolioEvent => typeof item?.at === "string" && typeof item?.kind === "string" && typeof item?.detail === "string").slice(0, MAX_EVENTS)
    : [];
  const snapshots = Array.isArray(raw.snapshots)
    ? raw.snapshots.filter((item): item is DailySnapshot => /^\d{4}-\d{2}-\d{2}$/.test(String(item?.date)) && Number.isFinite(item?.totalKrw) && Array.isArray(item?.holdings)).slice(0, MAX_SNAPSHOTS)
    : [];
  return { events, snapshots };
}

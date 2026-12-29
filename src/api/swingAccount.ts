/** The swing mock account published by market_report_pipeline/swing_account.py. */
import { reportJson } from "./reportTransport";

/** [bar start (epoch seconds, UTC), open, high, low, close, volume (newer records; null when unknown)] */
export type IntradayBar = [number, number, number, number, number] | [number, number, number, number, number, number | null];

export interface SwingTrade {
  id: string; date: string; at: string; ticker: string; side: "BUY" | "SELL";
  shares: number; price: number; fee: number; realizedPnl: number; reason: string;
}

export interface SwingPosition {
  ticker: string; name: string; setup: string; entryDate: string; entryAt: string; entryPrice: number;
  shares: number; initialShares: number; cost: number; stop: number; stopBasis: string; atr: number;
  target1: number; target2: number; mddTarget: number | null; firstHit: boolean;
  highestClose: number | null; sessionsHeld: number;
  /** Close of the latest bar the account has seen (the buy price right after a buy) and when it was observed. */
  lastPrice?: number | null; lastPriceAt?: string;
}

export interface SwingDay {
  date: string; equity: number; cash: number; returnRate: number; positions: number;
  buys: number; sells: number; realizedPnl: number;
}

export interface SwingAccount {
  startDate: string; initialCash: number; cash: number; feeRate: number;
  positions: SwingPosition[]; trades: SwingTrade[]; days: SwingDay[]; sessions: string[]; updatedAt?: string;
  /** Comparison only (swing_idle_cash.py): gain after fees had the idle cash been held in BIL. */
  idleCash?: { ticker: string; fees: number; days: { date: string; gain: number }[] };
  /** Set when the account was recalculated under the current rules from its first session (swing_rebuild.py). */
  rebuilt?: { at: string; rules: string; fromReleaseId?: string | null; previousReturnRate?: number | null };
}

export interface SwingCandidateNote {
  ticker: string; name: string; setup: string; stop: number; stopBasis: string;
  target1: number; target2: number; mddTarget: number | null; skipped: string | null;
}

export interface SwingSession {
  date: string; planDate: string | null; candidates: SwingCandidateNote[]; trades: SwingTrade[];
  stages: { open: string | null; checks: string[]; close: string | null };
  bars: Record<string, IntradayBar[]>; closed: boolean; note?: string;
  /** Quote source per ticker for the saved bars ("메리츠" or "Yahoo"). */
  sources?: Record<string, string>;
  positions?: SwingPosition[]; summary?: SwingDay;
}

/** Null before the account's first session (nothing published yet). */
export async function loadSwingAccount(): Promise<SwingAccount | null> {
  try {
    return await reportJson<SwingAccount>("/api/swing-reports", "/data/swing-reports/index.json");
  } catch (error) {
    if (error instanceof Error && /\((404|503)\)/.test(error.message)) return null;
    throw error;
  }
}

export async function loadSwingSession(day: string): Promise<SwingSession> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error("잘못된 거래일입니다.");
  return reportJson<SwingSession>(`/api/swing-reports/${day}`, `/data/swing-reports/${day}.json`);
}

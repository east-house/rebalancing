/**
 * ③ 매매 대상 of the portfolio report: what the chosen long-term method holds as its target, and
 * for each name what the account holds now or will do at the pending order. Dates are shown as the
 * account and the I1 report store them; nothing here decides a date.
 */
import type { I1Signal } from "./i1Signal";
import { isCashEtf, isCore, type AccountDay } from "./portfolioReportModel";
import type { StrategyId } from "./portfolioStrategies";

export type TargetKind = "core" | "cash" | "stock";

export interface TargetRow {
  ticker: string;
  name: string;
  kind: TargetKind;
  rank: number | null;
  sector: string | null;
  theme: string | null;
  /** Target share of equity; null when the method sets it only once the account runs (I2·C1·H2b). */
  weight: number | null;
  reason: string | null;
  /** What the account holds or does with this name. */
  status: string;
  /** Entered since the previous I1 report. */
  isNew: boolean;
  /** Held now but out of the target, so it is sold at the pending order. */
  leaving: boolean;
}

const kindOf = (ticker: string): TargetKind => (isCore(ticker) ? "core" : isCashEtf(ticker) ? "cash" : "stock");
const share = (value: number) => `${(value * 100).toFixed(1)}%`;
/** The fixed S&P 500 ETF share of I2·C1·H2b. */
const CORE_SHARE = 0.2;

const NOT_HELD = "미보유 · 배정 금액으로 1주를 살 수 없어 현금으로 둠";
function accountStatus(day: AccountDay, ticker: string): string {
  const held = day.holdings.find((item) => item.ticker === ticker);
  const heldText = held ? `보유 ${held.shares}주 · 비중 ${share(held.value / (day.equity || 1))}` : "";
  if (day.pending) {
    const at = `미국 ${day.pending.executionDate} 종가`;
    if (held && day.pending.halve?.includes(ticker)) return `${heldText} · ${at}에 ${day.pending.profitOnly ? "절반 매도" : "절반으로 낮춘 목표 비중으로 조정"} 예정`;
    if (day.pending.profitOnly && !isCashEtf(ticker)) return held ? heldText : NOT_HELD;
    return held ? `${heldText} · ${at}에 목표와 3%p 이상 차이 나면 조정` : `${at}에 매수 예정`;
  }
  return held ? heldText : NOT_HELD;
}

/** The account's own target: the pending order when there is one, otherwise the last applied target. */
export function accountTargets(day: AccountDay, signal: I1Signal | null): TargetRow[] {
  const nameOf = (ticker: string) => day.holdings.find((item) => item.ticker === ticker)?.name ?? "";
  const names = day.pending?.names
    ?? (day.targetNames ?? []).map((ticker) => ({ ticker, name: nameOf(ticker), weight: day.targetWeights?.[ticker] }));
  const details = day.pending?.selectionDetails ?? day.selectionDetails ?? [];
  const added = new Set(signal?.added ?? []);
  const rows = names.map((item): TargetRow => {
    const detail = details.find((row) => row.ticker === item.ticker);
    const kind = kindOf(item.ticker);
    return {
      ticker: item.ticker, name: item.name || nameOf(item.ticker), kind,
      rank: kind === "stock" ? detail?.rank ?? null : null,
      sector: detail?.sector ?? null, theme: detail?.theme ?? null,
      weight: item.weight ?? 1 / names.length,
      reason: detail?.reason ?? null,
      status: accountStatus(day, item.ticker),
      isNew: added.has(item.ticker), leaving: false,
    };
  });
  const listed = new Set(names.map((item) => item.ticker));
  const leaving = day.holdings.filter((item) => !listed.has(item.ticker)).map((item): TargetRow => ({
    ticker: item.ticker, name: item.name, kind: kindOf(item.ticker), rank: null, sector: null, theme: null, weight: 0, reason: null,
    status: day.pending ? `보유 ${item.shares}주 · 미국 ${day.pending.executionDate} 종가에 매도 예정` : `보유 ${item.shares}주 · 목표에 없음`,
    isNew: false, leaving: true,
  }));
  return [...rows, ...leaving];
}

/** Before an account starts: the latest I1 report's picks, with I1's equal weights or the fixed core share. */
export function signalTargets(signal: I1Signal, strategy: StrategyId): TargetRow[] {
  return signal.holdings.map((item): TargetRow => {
    const kind = kindOf(item.ticker);
    return {
      ticker: item.ticker, name: item.name, kind, rank: item.rank, sector: kind === "stock" ? item.sector : null, theme: null,
      weight: strategy === "i1" ? item.weight : kind === "core" ? CORE_SHARE : null,
      reason: null, status: "계좌 시작 전",
      isNew: signal.added.includes(item.ticker), leaving: false,
    };
  });
}

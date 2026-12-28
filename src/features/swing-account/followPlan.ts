/**
 * "따라 하기": the swing mock account's rules scaled to another amount of money. Mirrors the buy and
 * exit rules of market_report_pipeline/swing_account.py (SLOTS, size boost, setup skip, first-point
 * half sale, trailing exit, holding limits), so the numbers match what the account itself does.
 * Session dates are compared as the account's own ISO strings; nothing is converted.
 */
import type { SwingAccount, SwingPosition, SwingTrade } from "../../api/swingAccount";
import type { SwingPlan } from "./swingPlan";

/** One position gets at most initial cash ÷ SLOTS × the day's size (swing_account.SLOTS). */
export const SLOTS = 5;
const MAX_SIZE_MULTIPLIER = 1.33;
const BOOST = { trades: 20, on: 1.2, off: 1.0, factor: 1.5 };
const FIRST_TARGET_SESSIONS = 10;
const MAX_HOLD_SESSIONS = 20;
const SKIP_SETUP = "돌파";
const SKIP_SETUP_STATES = ["하락 추세"];
/** 추세 상승 sessions sell the rest only at the trailing exit, 4 ATR below the highest close. */
const TREND_UP = "추세 상승";

export function trailAtr(phase: string | null): number {
  return phase === TREND_UP ? 4 : 3;
}

/** Realized profit of each position, in the order the positions were fully sold (closed_lot_pnls). */
export function closedLotPnls(trades: SwingTrade[]): number[] {
  const left = new Map<string, number>();
  const pnl = new Map<string, number>();
  const done: number[] = [];
  for (const trade of trades) {
    if (trade.side === "BUY") {
      left.set(trade.ticker, (left.get(trade.ticker) ?? 0) + trade.shares);
      pnl.set(trade.ticker, pnl.get(trade.ticker) ?? 0);
      continue;
    }
    const remaining = (left.get(trade.ticker) ?? 0) - trade.shares;
    const total = (pnl.get(trade.ticker) ?? 0) + trade.realizedPnl;
    if (remaining <= 0) {
      done.push(total);
      left.delete(trade.ticker);
      pnl.delete(trade.ticker);
    } else {
      left.set(trade.ticker, remaining);
      pnl.set(trade.ticker, total);
    }
  }
  return done;
}

function profitFactor(pnls: number[]): number {
  const gains = pnls.filter((value) => value > 0).reduce((sum, value) => sum + value, 0);
  const losses = -pnls.filter((value) => value < 0).reduce((sum, value) => sum + value, 0);
  return losses ? gains / losses : gains ? Infinity : 0;
}

/** 1.5 while the account's size boost is on, else 1 (size_boost). */
export function sizeBoost(trades: SwingTrade[]): number {
  const pnls = closedLotPnls(trades);
  let on = false;
  for (let end = BOOST.trades; end <= pnls.length; end += 1) {
    const factor = profitFactor(pnls.slice(end - BOOST.trades, end));
    on = on ? factor >= BOOST.off : factor >= BOOST.on;
  }
  return on ? BOOST.factor : 1;
}

/** The plan's size as the account reads it (size_multiplier): ×1 when missing or out of range. */
export function planSize(plan: SwingPlan): number {
  const value = plan.sizeMultiplier;
  return typeof value === "number" && value > 0 && value <= MAX_SIZE_MULTIPLIER ? value : 1;
}

export interface FollowBuy {
  ticker: string;
  name: string;
  setup: string;
  reference: number;
  stop: number;
  target1: number;
  /** Whole shares at the reference price (fees included); the real count follows the opening price. */
  shares: number;
  /** Why the account would not buy it, or why the amount buys no share. */
  skip: string | null;
}

export interface FollowBuys {
  multiplier: number;
  boost: number;
  /** Amount for each buy: capital ÷ 5 × the day's size. */
  amount: number;
  items: FollowBuy[];
}

export function followBuys(plan: SwingPlan, account: SwingAccount, capital: number, state: string | null): FollowBuys {
  const boost = sizeBoost(account.trades);
  const multiplier = planSize(plan) * boost;
  const amount = (capital / SLOTS) * multiplier;
  const held = new Set(account.positions.map((item) => item.ticker));
  const items = plan.candidates.map((item) => {
    const shares = Math.floor(amount / (item.reference * (1 + account.feeRate)));
    const skip = held.has(item.ticker) ? "계좌가 이미 보유 중이라 새로 사지 않음"
      : item.setup === SKIP_SETUP && state !== null && SKIP_SETUP_STATES.includes(state) ? `${state} 날의 ${SKIP_SETUP} 셋업이라 사지 않음`
        : shares < 1 ? "배정 금액으로 1주 미만" : null;
    return { ticker: item.ticker, name: item.name, setup: item.setup, reference: item.reference, stop: item.stop, target1: item.target1, shares: skip ? 0 : shares, skip };
  });
  return { multiplier, boost, amount, items };
}

export interface FollowHolding {
  ticker: string;
  name: string;
  /** The account's shares scaled to the capital (whole shares). */
  shares: number;
  /** Whether a new follower should buy it now. */
  join: boolean;
  reason: string;
  /** What to order or check for the next session. */
  orders: string[];
}

const fmt = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function joinReason(position: SwingPosition, shares: number): string | null {
  const mark = position.lastPrice ?? position.entryPrice;
  if (position.firstHit) return "1차 익절 뒤 남은 절반이라 새로 사지 않음";
  if (mark <= position.stop) return "손절가 아래라 사지 않음";
  if (mark >= position.target1) return "1차 익절가에 닿아 사지 않음";
  if (shares < 1) return "비율로 줄이면 1주 미만";
  return null;
}

/** The orders the account's rules imply for the next session (apply_bar, final_target, settle). */
export function holdingOrders(position: SwingPosition, phase: string | null): string[] {
  const held = position.sessionsHeld + 1;
  const orders = [`손절 주문 ${fmt(position.stop)}`];
  if (!position.firstHit) {
    orders.push(`1차 익절가 ${fmt(position.target1)}에 절반 지정가 매도`);
    if (held >= FIRST_TARGET_SESSIONS) orders.push(`이번 거래일에 1차 익절가에 못 닿으면 종가에 전량 매도 (${FIRST_TARGET_SESSIONS}거래일)`);
  } else {
    const atr = trailAtr(phase);
    const highest = position.highestClose ?? position.lastPrice ?? position.entryPrice;
    orders.push(`종가가 ${fmt(highest - atr * position.atr)} 이하이면 종가에 매도 (최고 종가 −${atr} ATR, 최고 종가가 오르면 함께 오름)`);
    if (phase !== TREND_UP) {
      const mdd = position.mddTarget && position.mddTarget > position.target1 ? position.mddTarget : null;
      const final = mdd !== null ? Math.min(mdd, position.target2) : position.target2;
      orders.push(`${fmt(final)}에 나머지 지정가 매도 (${mdd !== null && mdd < position.target2 ? "MDD" : "2차"} 익절)`);
    }
  }
  if (held >= MAX_HOLD_SESSIONS) orders.push(`이번 거래일 종가에 전량 매도 (최대 보유 ${MAX_HOLD_SESSIONS}거래일)`);
  return orders;
}

export function followHoldings(account: SwingAccount, capital: number, phase: string | null): FollowHolding[] {
  const scale = capital / account.initialCash;
  return account.positions.map((position) => {
    const shares = Math.floor(position.shares * scale);
    const reason = joinReason(position, shares);
    return { ticker: position.ticker, name: position.name, shares, join: reason === null, reason: reason ?? "지금 따라 사도 됨", orders: holdingOrders(position, phase) };
  });
}

/** Whether the plan is for a session the account has not traded yet. */
export function planIsAhead(plan: SwingPlan, account: SwingAccount): boolean {
  const last = account.sessions.at(-1);
  return plan.tradeDate !== null && (last === undefined || plan.tradeDate > last);
}

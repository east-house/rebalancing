/** Display helpers shared by the swing-candidate table (desktop) and cards (phones). */
import { useSyncExternalStore } from "react";

import type { SwingCandidate } from "./tradingRules";

export const SETUP_BADGE: Record<string, "buy" | "primary" | "warning" | "default"> = {
  "돌파": "buy", "눌림 매수": "buy", "추세 추종": "primary", "전환 관찰": "default", "추격 금지": "warning", "제외": "default",
};

export const price = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Take-profit lines for the candle chart: the ATR points, then the MDD point. */
export const targetLines = (item: SwingCandidate) => [
  ...(item.plan?.targets ?? []).map((target, index) => ({ price: target.price, label: `${index + 1}차 익절` })),
  ...(item.mddTarget ? [{ price: item.mddTarget.price, label: "MDD 익절" }] : []),
];

/** Below Tailwind's md breakpoint the candidates are cards instead of a table. */
const PHONE = "(max-width: 767px)";

function subscribe(onChange: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
  const query = window.matchMedia(PHONE);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

const isPhone = () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(PHONE).matches;

/** True on phone widths; the prerender (no window) gets the table. */
export function useIsPhone(): boolean {
  return useSyncExternalStore(subscribe, isPhone, () => false);
}

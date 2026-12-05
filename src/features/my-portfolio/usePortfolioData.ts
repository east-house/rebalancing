import { useEffect, useState } from "react";

import { parseMarketDataPayload, type ClosePoint, type MarketDataPayload } from "../../api/marketData";
import { parseMarketHistoryPayload } from "../../api/marketHistory";
import type { Holding } from "./holdings";

const base = () => (typeof import.meta !== "undefined" ? import.meta.env?.BASE_URL ?? "/" : "/");

/** Latest closes and USD/KRW for every listed ticker; null until loaded or when unavailable. */
export function useLatestQuotes(): { payload: MarketDataPayload | null; error: string } {
  const [state, setState] = useState<{ payload: MarketDataPayload | null; error: string }>({ payload: null, error: "" });
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const response = await fetch(`${base()}api/market-data/latest`);
        if (!response.ok) throw new Error(`시세를 불러오지 못했습니다 (${response.status}).`);
        const payload = parseMarketDataPayload(await response.json());
        if (active) setState({ payload, error: "" });
      } catch (reason) {
        if (active) setState({ payload: null, error: reason instanceof Error ? reason.message : "시세를 불러오지 못했습니다." });
      }
    })();
    return () => { active = false; };
  }, []);
  return state;
}

/** About a year of closes per holding, for its trend; a ticker that fails simply has none. */
export function useHistories(holdings: readonly Holding[]): Map<string, ClosePoint[]> {
  const [histories, setHistories] = useState<Map<string, ClosePoint[]>>(new Map());
  const wanted = holdings.map((item) => `${item.market}/${item.ticker}`).sort().join(",");
  useEffect(() => {
    let active = true;
    const missing = wanted ? wanted.split(",").filter((key) => !histories.has(key)) : [];
    if (!missing.length) return undefined;
    (async () => {
      const loaded = await Promise.all(missing.map(async (key): Promise<[string, ClosePoint[]]> => {
        try {
          const response = await fetch(`${base()}api/market-data/history/${key.split("/").map(encodeURIComponent).join("/")}`);
          if (!response.ok) return [key, []];
          return [key, parseMarketHistoryPayload(await response.json()).prices];
        } catch {
          return [key, []];
        }
      }));
      if (active) setHistories((current) => new Map([...current, ...loaded]));
    })();
    return () => { active = false; };
  }, [wanted]); // eslint-disable-line react-hooks/exhaustive-deps -- `histories` is read only to skip loaded keys
  return histories;
}

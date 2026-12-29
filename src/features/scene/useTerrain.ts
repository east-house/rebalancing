import { useEffect, useState } from "react";

import { parseMarketHistoryPayload } from "../../api/marketHistory";
import { buildTerrain, type Terrain } from "./terrain";

/** The S&P 500 ETF whose closes the site already stores every day. */
export const TERRAIN_TICKER = "IVV";

/** The past year's closes up to `marketDate`; null while loading or when unavailable (the picture then shows no ridge). */
export function useTerrain(marketDate: string | undefined): Terrain | null {
  const [terrain, setTerrain] = useState<Terrain | null>(null);
  useEffect(() => {
    setTerrain(null);
    if (!marketDate) return;
    const controller = new AbortController();
    (async () => {
      try {
        const response = await fetch(`/api/market-data/history/US/${TERRAIN_TICKER}`, { headers: { accept: "application/json" }, signal: controller.signal });
        if (!response.ok) return;
        const { prices } = parseMarketHistoryPayload(await response.json());
        if (!controller.signal.aborted) setTerrain(buildTerrain(prices, marketDate));
      } catch {
        // Decoration with figures that the page also states in words: without it the page is complete.
      }
    })();
    return () => controller.abort();
  }, [marketDate]);
  return terrain;
}

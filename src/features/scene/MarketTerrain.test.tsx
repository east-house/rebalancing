import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import MarketTerrain from "./MarketTerrain";

const history = {
  schemaVersion: 1, instrument: { ticker: "IVV", name: "iShares Core S&P 500 ETF", country: "US", assetType: "ETF", currency: "USD" },
  prices: [{ date: "2026-12-22", close: 700 }, { date: "2026-12-23", close: 800 }, { date: "2026-12-24", close: 760 }, { date: "2026-12-28", close: 999 }],
};

afterEach(() => vi.unstubAllGlobals());

it("labels the peak and the last close the report knows, with their dates", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(history))));
  render(<MarketTerrain marketDate="2026-12-24" weather="partly">기술적 반등</MarketTerrain>);
  expect(await screen.findByText("800.00")).toBeTruthy();
  expect(screen.getByText("760.00")).toBeTruthy();
  expect(screen.getByText("최고 대비 -5.0%")).toBeTruthy();
  expect(screen.queryByText("999.00")).toBeNull();
  expect(screen.queryByText(/200일 평균/)).toBeNull(); // four closes are no 200-day average
});

it("keeps the words and shows no figures when the history is unavailable", async () => {
  const fetchImpl = vi.fn(async () => new Response("{}", { status: 404 }));
  vi.stubGlobal("fetch", fetchImpl);
  render(<MarketTerrain marketDate="2026-12-24" weather="rain">하락 추세</MarketTerrain>);
  await waitFor(() => expect(fetchImpl).toHaveBeenCalled());
  expect(screen.getByText("하락 추세")).toBeTruthy();
  expect(screen.queryByText(/1년 최고/)).toBeNull();
});

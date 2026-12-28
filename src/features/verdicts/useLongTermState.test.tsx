import { renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { loadPortfolioReport } from "../../api/portfolioReport";
import { useLongTermState } from "./useLongTermState";

vi.mock("../../api/portfolioReport", () => ({ loadPortfolioReport: vi.fn(async (day: string) => {
  if (day === "2026-12-19") throw new Error("404");
  return { market: { state: day === "latest" ? "경계" : "약세", ivv_vs_sma_200: -0.02 }, signal_market_date: "2026-12-17" };
}) }));

it("waits until enabled, drops the old day's value while moving, and never replaces a missing day with the latest", async () => {
  const hook = renderHook(({ enabled, date }: { enabled: boolean; date?: string }) => useLongTermState(enabled, date), { initialProps: { enabled: false, date: "2026-12-18" } });
  expect(loadPortfolioReport).not.toHaveBeenCalled();
  hook.rerender({ enabled: true, date: "2026-12-18" });
  await waitFor(() => expect(hook.result.current.value?.state).toBe("약세"));
  hook.rerender({ enabled: false, date: "2026-12-19" });
  expect(hook.result.current.value).toBeNull();
  hook.rerender({ enabled: true, date: "2026-12-19" });
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  expect(hook.result.current.value).toBeNull();
  expect(loadPortfolioReport).not.toHaveBeenCalledWith("latest");
});

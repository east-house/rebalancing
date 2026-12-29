// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import type { SwingAccount } from "../../api/swingAccount";
import SpyComparison from "./SpyComparison";

vi.mock("./benchmark", async (original) => ({
  ...(await original<typeof import("./benchmark")>()),
  loadSpyCloses: async () => [{ date: "2026-12-04", close: 200 }, { date: "2026-12-07", close: 202 }],
}));
afterEach(cleanup);

const account = { startDate: "2026-12-07", initialCash: 100, feeRate: 0.001, days: [{ date: "2026-12-07", equity: 99 }] } as unknown as SwingAccount;

it("shows the idle-cash comparison as its own row and leaves the account row alone", async () => {
  render(<SpyComparison account={{ ...account, idleCash: { ticker: "BIL", fees: 0.1, days: [{ date: "2026-12-07", gain: 0.5 }] } }} />);
  const row = (await screen.findByRole("rowheader", { name: "현금을 BIL로 굴렸다면" })).closest("tr")!;
  expect(within(row).getAllByText("−0.50%")).toHaveLength(2);
  expect(screen.getByRole("rowheader", { name: "모의계좌" }).closest("tr")!.textContent).toContain("−1.00%");
  expect(screen.getByText(/수수료 0.1%를 반영/)).toBeTruthy();
});

it("says the BIL price is pending instead of hiding the row", async () => {
  render(<SpyComparison account={account} />);
  expect(await screen.findByText("BIL 가격 대기 중")).toBeTruthy();
});

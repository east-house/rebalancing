import { render, screen, cleanup, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { advanceAccount, createAccount } from "./portfolioReportModel";
import { chain } from "./accountTestData";
import PortfolioReportPage from "./PortfolioReportPage";
import { loadC1Account } from "../../api/portfolioReport";
vi.mock("../../api/portfolioReport", () => ({ loadPortfolioReportIndex: vi.fn(async () => ({ reports: [] })), loadPortfolioReport: vi.fn(), loadPortfolioCoreQuote: vi.fn(), loadC1Account: vi.fn() }));
afterEach(() => { cleanup(); localStorage.clear(); });
it("views the saved historical account rather than pricing today's holdings backwards", async () => {
  const reports = chain(); reports[1].candidates.find(item => item.ticker === "A")!.rank = 20;
  // Built with the equal-weight path for brevity; the page only reads the published C1 record here.
  const account = { ...advanceAccount(createAccount("2026-08-31", 10000), reports), strategy: "c1" as const };
  vi.mocked(loadC1Account).mockResolvedValue({ ...account, shared: { updatedAt: "2026-12-28T10:40:00Z", halted: null } });
  render(<PortfolioReportPage onOpenReport={() => {}} onOpenPortfolioReport={() => {}} date="2026-08-31" />);
  expect(await screen.findByText(/2026-08-31 보고서/)).toBeTruthy();
  expect(screen.getByText(/아직 체결된 보유 종목이 없습니다/)).toBeTruthy();
  expect(screen.getByText("체결 내역이 없습니다.")).toBeTruthy();
});

it("lists every account day in the sidebar, newest first, each opening its dated page", async () => {
  const reports = chain();
  const account = { ...advanceAccount(createAccount("2026-08-31", 10000), reports), strategy: "c1" as const };
  vi.mocked(loadC1Account).mockResolvedValue({ ...account, shared: { updatedAt: "2026-12-28T10:40:00Z", halted: null } });
  render(<PortfolioReportPage onOpenReport={() => {}} onOpenPortfolioReport={() => {}} date={account.days[0].reportDate} />);
  const list = await screen.findByRole("list", { name: "일별 자산 기록" });
  const links = within(list).getAllByRole("link");
  expect(links.map(link => link.getAttribute("href"))).toEqual([...account.days].reverse().map(day => `/portfolio-report/${day.reportDate}`));
  expect(links.at(-1)!.getAttribute("aria-current")).toBe("page");
  expect(screen.getByRole("link", { name: "최신 계좌" }).getAttribute("aria-current")).toBeNull();
});

it("falls back to the latest day and says so when the dated page has no account day", async () => {
  const account = { ...advanceAccount(createAccount("2026-08-31", 10000), chain()), strategy: "c1" as const };
  vi.mocked(loadC1Account).mockResolvedValue({ ...account, shared: { updatedAt: "2026-12-28T10:40:00Z", halted: null } });
  render(<PortfolioReportPage onOpenReport={() => {}} onOpenPortfolioReport={() => {}} date="2020-01-02" />);
  expect(await screen.findByText(/2020-01-02 보고일 기록이 없어 최신 계좌를 보여줍니다/)).toBeTruthy();
});

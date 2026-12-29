import { render, screen, cleanup, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { loadC1Account, loadPortfolioCashQuote, loadPortfolioCoreQuote, loadPortfolioReport, loadPortfolioReportIndex, loadPortfolioStrategyInputs, type SharedC1Account } from "../../api/portfolioReport";
import { ACCOUNT_KEY, LEGACY_KEY, createAccount } from "./portfolioReportModel";
import { updateAccount } from "./accountUpdate";
import { chain } from "./accountTestData";
import PortfolioReportPage from "./PortfolioReportPage";
vi.mock("../../api/portfolioReport", () => ({ loadPortfolioReport: vi.fn(), loadPortfolioReportIndex: vi.fn(), loadPortfolioCoreQuote: vi.fn(),
  loadPortfolioCashQuote: vi.fn(), loadPortfolioStrategyInputs: vi.fn(), loadC1Account: vi.fn() }));
const navigation = { onOpenReport: vi.fn(), onOpenPortfolioReport: vi.fn() };
const C1_KEY = `${ACCOUNT_KEY}.c1`;
const series = (seed: number, drift: number) => Array.from({ length: 252 }, (_, t) => drift + 0.01 * Math.sin(seed * 7 + t * 1.3));
beforeEach(() => {
  localStorage.clear(); vi.clearAllMocks();
  const reports = chain();
  const of = (day: string) => reports.find(item => item.report_date_kst === day)!;
  vi.mocked(loadPortfolioReportIndex).mockResolvedValue({ reports: reports.map(item => ({ reportDate: item.report_date_kst, marketDate: item.signal_market_date })) });
  vi.mocked(loadPortfolioReport).mockImplementation(async day => (day === "latest" ? reports.at(-1)! : of(day!)));
  vi.mocked(loadPortfolioCoreQuote).mockImplementation(async day => ({ schema_version: 1, report_date_kst: day, signal_market_date: of(day).signal_market_date,
    ticker: "SPYM", name: "SPDR Portfolio S&P 500 ETF", proxy_for: "IVV", close: 60 }));
  vi.mocked(loadPortfolioCashQuote).mockImplementation(async day => ({ schema_version: 1, report_date_kst: day, signal_market_date: of(day).signal_market_date,
    ticker: "BIL", name: "SPDR Bloomberg 1-3 Month T-Bill ETF", proxy_for: "cash", close: 91 }));
  vi.mocked(loadPortfolioStrategyInputs).mockImplementation(async day => ({ schema_version: 1, report_date_kst: day, signal_market_date: of(day).signal_market_date, tickers: {},
    returns: { IVV: series(1, 0.0004), A: series(2, 0.003), B: series(3, 0.002), C: series(4, 0.001), D: series(5, 0.0015) },
    i2: { ivv_weight: 0.2, stock_cap_each_full_kelly: 0.4, stock_budget_full_kelly: 0.8, kelly_fraction: 0.5, lookback: 252, min_observations: 126, fee_daily: 0.0002 },
    s1: { ivv_weight: 0.2, stock_budget: 0.8, positions: 3, pool_size: 20, hold_order_rank: 5, max_names_per_gics_sector: 1, pool_price_weight: 0.2, price_margin: 0.9, ordering: "mom_12_1", ordering_source: "test" } }));
});
afterEach(cleanup);
const targetsTable = () => screen.getByRole("columnheader", { name: "계좌에서" }).closest("table")!;
/** The account the pipeline would publish: the page's own update code on the same reports. */
async function shared(halted: SharedC1Account["shared"]["halted"] = null): Promise<SharedC1Account> {
  const account = await updateAccount(createAccount("2026-08-31", 10000, "c1", 0.4), await loadPortfolioReportIndex());
  return { ...account, shared: { updatedAt: "2026-12-28T10:40:00Z", halted } };
}

it("reads the shared C1 account instead of calculating one: no start form, whole shares, SPYM core and BIL", async () => {
  const account = await shared();
  vi.mocked(loadC1Account).mockResolvedValue(account);
  vi.mocked(loadPortfolioCoreQuote).mockClear();
  render(<PortfolioReportPage {...navigation} />);
  expect(await screen.findByLabelText("계좌 손익 요약")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "이 금액으로 계좌 시작" })).toBeNull();
  expect(screen.queryByRole("button", { name: "기존 계좌를 보관하고 새로 시작" })).toBeNull();
  expect(screen.getByText(/공용 C1 계좌 · 시작 2026-08-31 · 초기 투자금 \$10,000\.00/)).toBeTruthy();
  expect(loadPortfolioCoreQuote).not.toHaveBeenCalled();
  expect(screen.getByText("단기국채 ETF (BIL)")).toBeTruthy();
  expect(within(targetsTable()).getAllByText(/^보유 \d+주 · 비중 /).length).toBeGreaterThan(0);
  const list = screen.getByRole("list", { name: "일별 자산 기록" });
  expect(within(list).getAllByRole("link")).toHaveLength(account.days.length);
});

it("says where the account stopped when a later report could not be applied yet", async () => {
  vi.mocked(loadC1Account).mockResolvedValue(await shared({ reportDate: "2026-09-03", reason: "2026-09-03: SPYM 종가 없음" }));
  render(<PortfolioReportPage {...navigation} />);
  expect(await screen.findByText(/2026-09-03 보고서는 아직 계산에 필요한 자료가 없어/)).toBeTruthy();
});

it("shows the loading failure and that the account is being prepared", async () => {
  vi.mocked(loadC1Account).mockRejectedValue(new Error("보고서 조회 실패 (404)"));
  render(<PortfolioReportPage {...navigation} />);
  expect((await screen.findByRole("alert")).textContent).toContain("404");
  expect(screen.getByText(/C1 계좌를 준비하고 있습니다/)).toBeTruthy();
});

it("keeps browser-made accounts, the old C1 one included, for download and leaves them untouched", async () => {
  vi.mocked(loadC1Account).mockResolvedValue(await shared());
  localStorage.setItem(ACCOUNT_KEY, JSON.stringify({ version: 3, marker: "i1" }));
  localStorage.setItem(C1_KEY, JSON.stringify({ version: 3, marker: "c1" }));
  localStorage.setItem(LEGACY_KEY, JSON.stringify({ positions: [{ shares: 1.234 }] }));
  render(<PortfolioReportPage {...navigation} />);
  expect(await screen.findByRole("button", { name: "c1-browser-account-backup.json" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "i1-account-backup.json" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "previous-portfolio-backup.json" })).toBeTruthy();
  expect(localStorage.getItem(C1_KEY)).toContain("marker");
  expect(localStorage.getItem(LEGACY_KEY)).toContain("1.234");
});

it("keeps the long lists of dividends and trades below the targets", async () => {
  vi.mocked(loadC1Account).mockResolvedValue(await shared());
  render(<PortfolioReportPage {...navigation} />);
  await screen.findByRole("heading", { name: "매수·매도 내역" });
  const titles = screen.getAllByRole("heading").map(item => item.textContent ?? "");
  const order = ["① 모의계좌 결과", "보유 종목과 수익", "② 현재 환경", "③ 매매 대상", "④ 배당과 거래 내역", "매수·매도 내역"].map(name => titles.indexOf(name));
  expect(order.every((value, index) => value >= 0 && (index === 0 || value > order[index - 1]))).toBe(true);
});

it("shows the account, the environment, then the targets", async () => {
  vi.mocked(loadC1Account).mockRejectedValue(new Error("404"));
  render(<PortfolioReportPage {...navigation} />);
  expect((await screen.findAllByText(/2026\.09\.02 I1 보고서/)).length).toBeGreaterThan(0);
  const titles = screen.getAllByRole("heading").map(item => item.textContent ?? "");
  const order = ["① 모의계좌 결과", "② 현재 환경", "③ 매매 대상"].map(name => titles.indexOf(name));
  expect(order.every((value, index) => value >= 0 && (index === 0 || value > order[index - 1]))).toBe(true);
  // Without the account: the I1 picks, the core at 20% and the stock weights set by half Kelly at the start.
  expect(within(targetsTable()).getAllByText("계좌 시작 전")).toHaveLength(5);
  expect(within(targetsTable()).getByText("20.0%")).toBeTruthy();
});

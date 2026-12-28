import { fireEvent, render, screen, waitFor, cleanup, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { loadPortfolioCashQuote, loadPortfolioCoreQuote, loadPortfolioReport, loadPortfolioReportIndex, loadPortfolioStrategyInputs } from "../../api/portfolioReport";
import { ACCOUNT_KEY, LEGACY_KEY } from "./portfolioReportModel";
import { chain } from "./accountTestData";
import PortfolioReportPage from "./PortfolioReportPage";
vi.mock("../../api/portfolioReport", () => ({ loadPortfolioReport: vi.fn(), loadPortfolioReportIndex: vi.fn(), loadPortfolioCoreQuote: vi.fn(),
  loadPortfolioCashQuote: vi.fn(), loadPortfolioStrategyInputs: vi.fn() }));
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
const startButton = () => screen.getByRole("button", { name: "이 금액으로 계좌 시작" }) as HTMLButtonElement;
async function ready() {
  render(<PortfolioReportPage {...navigation} />);
  await waitFor(() => expect(startButton().disabled).toBe(false));
}
const targetsTable = () => screen.getByRole("columnheader", { name: "계좌에서" }).closest("table")!;

it("runs C1 only: no method picker, comparison or bulk start", async () => {
  await ready();
  expect(screen.queryByLabelText("매매법 선택")).toBeNull();
  expect(screen.queryByRole("button", { name: "4가지 매매법 동시 시작" })).toBeNull();
  expect(screen.queryByRole("heading", { name: "매매법 비교" })).toBeNull();
  expect(screen.getByRole("heading", { name: "C1 가상계좌 시작하기" })).toBeTruthy();
  // C1's design keeps 40% in BIL.
  expect((screen.getByLabelText("현금 비중") as HTMLSelectElement).value).toBe("0.4");
});

it("starts a C1 account that holds whole shares, SPYM for the core and the cash share in BIL", async () => {
  await ready();
  fireEvent.change(screen.getByLabelText("초기 투자금(USD)"), { target: { value: "10000" } });
  fireEvent.click(startButton());
  expect(await screen.findByLabelText("계좌 손익 요약")).toBeTruthy();
  expect(screen.getByRole("heading", { name: "보유 종목과 수익" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "매수·매도 내역" })).toBeTruthy();
  const saved = JSON.parse(localStorage.getItem(C1_KEY)!);
  expect(saved.strategy).toBe("c1"); expect(saved.cashReserve).toBe(0.4); expect(saved.days).toHaveLength(3);
  expect(saved.holdings.every((item: { shares: number }) => Number.isInteger(item.shares))).toBe(true);
  const tickers = saved.holdings.map((item: { ticker: string }) => item.ticker);
  expect(tickers).toContain("SPYM"); expect(tickers).toContain("BIL"); expect(tickers).not.toContain("IVV");
  expect(screen.getByText("단기국채 ETF (BIL)")).toBeTruthy();
  expect(within(targetsTable()).getAllByText(/^보유 \d+주 · 비중 /).length).toBeGreaterThan(0);
});

it("starts with the chosen start date and cash share", async () => {
  await ready();
  fireEvent.change(screen.getByLabelText("시작 보고일"), { target: { value: "2026-09-01" } });
  fireEvent.change(screen.getByLabelText("현금 비중"), { target: { value: "0.2" } });
  fireEvent.click(startButton());
  expect(await screen.findByLabelText("계좌 손익 요약")).toBeTruthy();
  const saved = JSON.parse(localStorage.getItem(C1_KEY)!);
  expect(saved.startDate).toBe("2026-09-01"); expect(saved.cashReserve).toBe(0.2);
  expect(screen.getAllByText(/현금 몫\(BIL 보유\) 20.0% 설정 \(기본 40.0%\)/).length).toBeGreaterThan(0);
});

it("stops with a clear message instead of trading when the SPYM close is not published", async () => {
  vi.mocked(loadPortfolioCoreQuote).mockRejectedValue(new Error("404"));
  await ready();
  fireEvent.click(startButton());
  expect((await screen.findByRole("alert")).textContent).toContain("SPYM");
  expect(localStorage.getItem(C1_KEY)).toBeNull();
});

it("stops when the BIL close is not published", async () => {
  vi.mocked(loadPortfolioCashQuote).mockRejectedValue(new Error("404"));
  await ready();
  fireEvent.click(startButton());
  expect((await screen.findByRole("alert")).textContent).toContain("BIL");
  expect(localStorage.getItem(C1_KEY)).toBeNull();
});

it("does not save a partially updated account when a required report fails", async () => {
  await ready();
  vi.mocked(loadPortfolioReport).mockRejectedValue(new Error("missing report"));
  fireEvent.click(startButton());
  expect(await screen.findByRole("alert")).toHaveProperty("textContent", "missing report");
  expect(localStorage.getItem(C1_KEY)).toBeNull();
});

it("keeps the records of the methods it no longer runs for download and leaves them untouched", async () => {
  localStorage.setItem(ACCOUNT_KEY, JSON.stringify({ version: 3, marker: "i1" }));
  localStorage.setItem(LEGACY_KEY, JSON.stringify({ positions: [{ shares: 1.234 }] }));
  await ready();
  expect(screen.getByRole("button", { name: "i1-account-backup.json" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "previous-portfolio-backup.json" })).toBeTruthy();
  expect(localStorage.getItem(ACCOUNT_KEY)).toContain("marker");
  expect(localStorage.getItem(LEGACY_KEY)).toContain("1.234");
});

it("shows the environment, the targets with the account's status, then the account itself", async () => {
  await ready();
  expect(screen.getByRole("heading", { name: "① 현재 환경" })).toBeTruthy();
  expect((await screen.findAllByText(/2026\.09\.02 I1 보고서/)).length).toBeGreaterThan(0);
  const titles = screen.getAllByRole("heading").map(item => item.textContent ?? "");
  const order = ["① 현재 환경", "② 매매 대상", "③ 실제 계좌"].map(name => titles.indexOf(name));
  expect(order.every((value, index) => value >= 0 && (index === 0 || value > order[index - 1]))).toBe(true);
  // Before the account starts: the I1 picks, the core at 20% and the stock weights set by half Kelly at the start.
  expect(within(targetsTable()).getAllByText("계좌 시작 전")).toHaveLength(5);
  expect(within(targetsTable()).getAllByText("계좌 시작 시 계산")).toHaveLength(4);
  expect(within(targetsTable()).getByText("20.0%")).toBeTruthy();
});

it("lists the months under the account and opens a month's report: its review, targets and result", async () => {
  await ready();
  fireEvent.change(screen.getByLabelText("초기 투자금(USD)"), { target: { value: "10000" } });
  fireEvent.click(startButton());
  expect(await screen.findByRole("heading", { name: "월별 성과" })).toBeTruthy();
  expect(screen.getByRole("link", { name: "2026년 9월 보고서" }).getAttribute("href")).toBe("/portfolio-report/2026-09");
  cleanup();
  render(<PortfolioReportPage {...navigation} month="2026-09" />);
  expect(await screen.findByRole("heading", { name: "2026년 9월 C1 월간 보고서" })).toBeTruthy();
  expect(await screen.findByRole("heading", { name: "① 이달의 환경" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "② 이달의 매매 대상" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "③ 이달의 계좌" })).toBeTruthy();
  // The month starts from August's last total and ends at the last September report.
  const summary = screen.getByLabelText("이달의 계좌 요약");
  const saved = JSON.parse(localStorage.getItem(C1_KEY)!);
  const money = (value: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);
  expect(within(summary).getByText(money(saved.days[0].equity))).toBeTruthy();
  expect(within(summary).getByText(money(saved.days.at(-1).equity))).toBeTruthy();
  expect(screen.getByRole("link", { name: "← 2026년 8월" }).getAttribute("href")).toBe("/portfolio-report/2026-08");
});

it("asks to start the account first when a month is opened without one", async () => {
  render(<PortfolioReportPage {...navigation} month="2026-09" />);
  expect(await screen.findByText(/월간 보고서는 이 브라우저의 C1 가상계좌로 만듭니다/)).toBeTruthy();
});

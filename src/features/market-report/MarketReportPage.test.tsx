import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { MarketReportBundle, MarketReportIndex } from "../../api/marketReports";
import MarketReportPage from "./MarketReportPage";

const reportJson: MarketReportBundle = {
  schemaVersion: 2,
  displayDate: "2026-08-17",
  marketDate: "2026-08-14",
  generatedAt: "2026-08-17T07:40:00+09:00",
  purpose: "market intelligence only; no portfolio or orders",
  dashboardImage: "/api/market-reports/2026-08-17/dashboard",
  summary: {
    state: {
      state: "상승 확산",
      risk_level: "낮음",
      interpretation: "상승이 다수 종목으로 확산되고 있습니다.",
      sp500_return_1d: -0.0017,
      sp500_return_20d: 0.044,
      breadth_positive_1d: 0.507,
      breadth_above_ma50: 0.703,
      breadth_above_ma200: 0.745,
    },
    topSector: {
      sector: "Health Care",
      sector_display: "건강관리 (Health Care)",
      leader: "LLY",
      relative_20d: 0.017,
      score_change_1d: -1.2,
      rank_change_1d: 0,
    },
    weakestSector: {
      sector: "Utilities",
      sector_display: "유틸리티 (Utilities)",
      relative_20d: -0.067,
    },
    topTheme: {
      theme: "사이버보안",
      leader: "CRWD",
      relative_20d: 0.034,
      score_change_1d: 1.5,
      rank_change_1d: 1,
    },
  },
  indices: [{
    category: "주가지수",
    name: "S&P 500",
    ticker: "^GSPC",
    return_1d: -0.0017,
    return_20d: 0.044,
    ma200_gap: 0.1,
    chart_phase: "과열 상승",
  }],
  risks: [],
  sectors: [{
    sector: "Health Care",
    sector_display: "건강관리 (Health Care)",
    leader: "LLY",
    rank: 1,
    sector_score: 80.9,
    relative_20d: 0.017,
  }],
  themes: [{
    theme: "사이버보안",
    proxy: "CIBR",
    leader: "CRWD",
    rank: 1,
    theme_score: 78.8,
    relative_20d: 0.034,
  }],
  leaders: [],
  macro: [
    { series: "DGS10", indicator: "미국 10년물", value: 4.1, change: -0.05, unit: "%", observation_date: "2026-08-14", interpretation: "장기금리 하락" },
    { series: "CPIAUCSL", indicator: "CPI", value: 3, change: -0.1, unit: "%", observation_date: "2026-08-14", interpretation: "물가 변화" },
  ],
  todayEvents: [],
  upcomingEvents: [],
  news: [],
  macroAxes: [
    { axis: "성장", status: "개선", tone: "positive", evidence: "소매판매 6.82%", market_read: "경기민감 업종 확인" },
    { axis: "물가", status: "재가속", tone: "caution", evidence: "CPI·근원 CPI·PCE 전년비의 직전 발표 대비 변화로 판정", market_read: "2년물 금리 확인" },
    { axis: "금리·유동성", status: "완화 방향", tone: "positive", evidence: "10년물 -0.05%p", market_read: "금리 민감 자산의 반응 확인" },
    { axis: "위험선호", status: "혼조·중립", tone: "neutral", evidence: "VIX 23.81, 중기 상승 참여도 63.3%", market_read: "참여 확인" },
  ],
  newsClusters: [],
  transmissions: [{
    driver: "장기금리",
    confirmation: "미확인",
    change: "미 10년물 직전 변화 -0.05%p",
    expected: "하락 시 성장주·부동산 우호",
    observed: "정보기술·부동산 평균 1일 상대 0.0%",
  }],
  quality: {
    ma50_breadth: {
      window_start: "2026-06-04",
      window_end: "2026-08-14",
      eligible_count: 502,
      universe_count: 503,
      passed: true,
    },
  },
};

const indexJson: MarketReportIndex = {
  schemaVersion: 2,
  updatedAt: "2026-08-17T07:40:00+09:00",
  latestDisplayDate: "2026-08-17",
  reports: [{
    displayDate: "2026-08-17",
    marketDate: "2026-08-14",
    generatedAt: "2026-08-17T07:40:00+09:00",
    state: "상승 확산",
    riskLevel: "낮음",
    topSector: "건강관리 (Health Care)",
    topTheme: "사이버보안",
  }],
};

const loadMarketReport = vi.fn();
const loadMarketReportIndex = vi.fn();

vi.mock("../../api/marketReports", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/marketReports")>();
  return {
    ...actual,
    loadMarketReport: () => loadMarketReport(),
    loadMarketReportIndex: () => loadMarketReportIndex(),
  };
});

describe("시장 리포트 화면", () => {
  beforeEach(() => {
    loadMarketReportIndex.mockResolvedValue(indexJson);
    loadMarketReport.mockResolvedValue(reportJson);
  });

  it("요약 → 전일 시장 → 움직임 배경 → 주도 업종 → 추세·위험 → 경제 배경 → 다음 일정 → 원자료 순서로 명사형 제목을 보여 준다", async () => {
    render(<MarketReportPage onOpenReport={vi.fn()} onOpenPortfolioReport={vi.fn()} now={new Date("2026-08-17T01:00:00Z")} />);

    expect(await screen.findByRole("heading", { name: "핵심 요약" })).toBeTruthy();
    expect(document.querySelectorAll(".report-section__head > div > span, .report-section-label").length).toBe(0); // no one-word step labels above titles
    const headings = screen.getAllByRole("heading", { level: 2 }).map((node) => node.textContent);
    expect(headings).toEqual(["핵심 요약", "오늘의 이슈", "전일 시장", "움직임 배경", "주도 업종과 대장주", "지수 추세와 위험", "경제 배경", "다음 일정", "경제지표·대장주 원자료"]);
    const toc = screen.getAllByRole("link").map((link) => link.textContent);
    expect(toc).toEqual(expect.arrayContaining(["1 · 핵심 요약", "2 · 오늘의 이슈", "3 · 전일 시장", "4 · 움직임 배경", "5 · 주도 업종과 대장주", "6 · 지수 추세와 위험", "7 · 경제 배경", "8 · 다음 일정", "9 · 원자료"]));
    // Every summary line links down to its section.
    const summaryLinks = [...document.querySelectorAll(".report-summary a")].map((link) => link.getAttribute("href"));
    expect(summaryLinks).toEqual(expect.arrayContaining(["#day", "#drivers", "#structure", "#leadership", "#macro-axes", "#watch"]));
    expect(summaryLinks.every((href) => href && document.querySelector(href))).toBe(true);
    // Removed duplicates: the change tiles and the separate macro-reaction section.
    expect(screen.queryByText("전일·직전 발표 대비")).toBeNull();
    expect(screen.queryByRole("heading", { name: "매크로 변수와 시장 반응" })).toBeNull();
    // Explanations sit behind the "!" next to each title and open on demand.
    const readingTip = screen.getByRole("button", { name: "지수 추세와 위험 읽기 설명" });
    expect(readingTip.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(readingTip);
    expect(readingTip.getAttribute("aria-expanded")).toBe("true");
    expect(document.getElementById(readingTip.getAttribute("aria-controls") ?? "")?.hidden).toBe(false);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(readingTip.getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelectorAll(".report-section-help").length).toBe(0);
    expect(screen.getByText("과열 상승").className).toContain("is-caution"); // raw pipeline name still coloured
    expect(screen.getByAltText(/미국 시장 차트/)).toBeTruthy();
    expect(screen.getByText(/종가가 50일 이동평균선 위에 있는 종목 비율/)).toBeTruthy();
    expect(screen.getByText(/현재 계산 2026.06.04~2026.08.14 · 502\/503종목 · 원자료 검증 통과/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "시장 차트 확대해서 보기" }));
    expect(screen.getByRole("dialog", { name: "시장 차트 확대 보기" })).toBeTruthy();
    const expandedImage = screen.getByAltText(/시장 차트 확대 이미지/);
    fireEvent.error(expandedImage);
    expect(expandedImage.getAttribute("src")).toBe("/data/market-reports/2026-08-17.png");
    // 경제 배경 holds only the slow-moving axes; same-day reactions are in 움직임 배경.
    const axisNames = [...document.querySelectorAll(".report-axis-grid article > div > span")].map((node) => node.textContent);
    expect(axisNames).toEqual(["경기", "물가", "금리·달러", "투자심리"]);
    expect(screen.getByText(/전년비 CPI 3\.00%\(직전 대비 −0\.10%p\)/)).toBeTruthy(); // inflation card shows its numbers
    const rateCard = screen.getByText("금리·달러").closest("article");
    expect(rateCard?.textContent).not.toContain("확인할 점");
    expect(rateCard?.querySelector(".report-axis-reaction")).toBeNull();
    const reaction = screen.getByText("금리 → 성장주·부동산").closest("li");
    expect(reaction?.textContent).toContain("반응 거의 없음"); // yield observed on the market date, so it is judged
    expect(document.body.textContent).not.toMatch(/예상대로|예상과 반대/);
    expect(rateCard?.textContent).toContain("10년물 −0.05%p"); // pipeline hyphen shown as a minus sign
    expect(reaction?.textContent).toContain("정보기술·부동산 평균 1일 상대 0.0%");
    // Raw data: every change carries its sign as text.
    expect(screen.getAllByText("−0.05%p").length).toBeGreaterThan(0);
    expect(screen.queryByText("화면 기준일")).toBeNull();
    expect(screen.queryByText("미국 거래일")).toBeNull();
    const menu = screen.getByRole("navigation", { name: "주요 메뉴" });
    expect(within(menu).getByRole("link", { name: "시장 리포트" }).getAttribute("aria-current")).toBe("page");
    expect(within(menu).getAllByRole("link").map((link) => link.textContent)).toEqual(["홈", "시장 리포트", "매매 리포트", "포트폴리오 리포트", "테마 및 섹터", "투자 도구", "가이드"]);
    expect(screen.queryByRole("button", { name: "포트폴리오 관리" })).toBeNull();
    expect(screen.queryByRole("button", { name: "ETF비교" })).toBeNull();
    expect(screen.queryByRole("button", { name: "매매테스트 보고서" })).toBeNull();
    expect(screen.queryByRole("button", { name: "SOXL LOC" })).toBeNull();
    expect(screen.queryByRole("button", { name: "한국 종목 후보" })).toBeNull();
  });

  it("위험·자산은 주가지수와 나눠 읽는 법을 붙이고, 기준이 다른 값은 이름으로 구분한다", async () => {
    loadMarketReport.mockResolvedValue({
      ...reportJson,
      indices: [{ ...reportJson.indices[0], chart_phase: "상승 추세" }],
      risks: [
        { category: "위험·자산", name: "VIX", ticker: "^VIX", return_1d: -0.1, return_20d: 0.22, ma200_gap: 0.26, chart_phase: "눌림목" },
        { category: "위험·자산", name: "High Yield Bonds", ticker: "HYG", return_1d: 0.001, return_20d: -0.01, ma200_gap: -0.02, chart_phase: "하락 추세" },
      ],
      summary: { ...reportJson.summary, state: { ...reportJson.summary.state, cap_vs_equal_weight_20d_gap: -0.047, ndx_drawdown_52w: -0.144, sp500_drawdown_52w: -0.067 } },
      leaders: [{ scope: "sector", group: "Health Care", group_display: "건강관리", company_ticker: "LLY", return_20d: 0.05, return_60d: 0.1, chart_phase: "상승 추세", risk_note: "20일선 이탈 여부 확인" }],
    });
    render(<MarketReportPage onOpenReport={vi.fn()} onOpenPortfolioReport={vi.fn()} now={new Date("2026-08-17T01:00:00Z")} />);

    expect(await screen.findByRole("heading", { name: "미국 증시 시황" })).toBeTruthy();
    expect(screen.getByText(/한국 보고일 · 미국장 2026\.08\.14/)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "위험 지표" })).toBeTruthy();
    expect(screen.getByText("오르면 시장 불안 확대")).toBeTruthy();
    const vixRow = screen.getByText("오르면 시장 불안 확대").closest("tr");
    expect(vixRow?.textContent).not.toContain("눌림목"); // VIX gets no stock trend phase
    const hyPhase = screen.getAllByText("하락 추세").find((node) => node.closest("tr")?.textContent?.includes("HYG"));
    expect(hyPhase?.className).not.toContain("is-caution"); // risk assets are not coloured good/bad
    const indexPhase = screen.getAllByText("상승 추세").find((node) => node.closest("tr")?.textContent?.includes("S&P 500"));
    expect(indexPhase?.className).toContain("is-positive");
    expect(screen.getByText("20일 수익률")).toBeTruthy();
    // One conclusion that reads the index together with breadth.
    const outlook = screen.getByRole("region", { name: "핵심 요약" });
    // Response principles moved to the trading report; the summary links there instead.
    expect(within(outlook).queryByRole("heading", { name: "대응 원칙" })).toBeNull();
    expect(within(outlook).getByRole("link", { name: "매매 리포트" }).getAttribute("href")).toBe("/trading");
    expect(within(outlook).getByText("전일 보합 · 지수와 다수 종목 모두 상승 추세")).toBeTruthy();
    expect(within(outlook).getByText(/나스닥100 고점 대비 −14\.4%/)).toBeTruthy();
    expect(within(outlook).getByText(/20일간 4\.7%p 덜 올랐습니다/)).toBeTruthy();
    expect(within(outlook).getByText(/10년물 금리 4\.10%\(−0\.05%p\)/)).toBeTruthy(); // same-day yield is a driver
    expect(screen.queryByText("시장 국면")).toBeNull(); // the hero no longer repeats the state
    expect(screen.getByText(/50일선 위 종목 비율 63\.3%/)).toBeTruthy(); // same term as the rest of the page
    expect(screen.getByText("2026년 8월분")).toBeTruthy(); // monthly CPI
    expect(within(document.getElementById("macro") as HTMLElement).getByText("2026.08.14")).toBeTruthy(); // daily 10-year yield keeps its date
  });
  it("직전 미국장 리포트와 비교한 전일 대비 변화 단락을 핵심 요약 다음에 보여 준다", async () => {
    const previousItem = { ...indexJson.reports[0]!, displayDate: "2026-08-14", marketDate: "2026-08-13", state: "조정" };
    loadMarketReportIndex.mockResolvedValue({ ...indexJson, reports: [indexJson.reports[0]!, previousItem] });
    const previous = { ...reportJson, displayDate: "2026-08-14", marketDate: "2026-08-13", summary: { ...reportJson.summary, state: { ...reportJson.summary.state, state: "조정" } } };
    loadMarketReport.mockResolvedValueOnce(reportJson).mockResolvedValueOnce(previous);
    render(<MarketReportPage onOpenReport={vi.fn()} onOpenPortfolioReport={vi.fn()} now={new Date("2026-08-17T01:00:00Z")} />);

    const section = await screen.findByRole("region", { name: "전일 대비 변화" });
    expect(within(section).getByText(/전일 '조정'에서/)).toBeTruthy();
    const headings = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(headings.slice(0, 4)).toEqual(["핵심 요약", "오늘의 이슈", "전일 대비 변화", "전일 시장"]);
  });

  it("다시 작성한 리포트에서 발행 시각 이후 뉴스를 뺐으면 그 사실과 빈 목록을 알려 준다", async () => {
    loadMarketReport.mockResolvedValue({ ...reportJson, news: [], newsClusters: [], newsRevision: { cutoff: "2026-08-16T22:30:00+00:00", removed: [{ title: "late" }, { title: "later" }] } });
    render(<MarketReportPage onOpenReport={vi.fn()} onOpenPortfolioReport={vi.fn()} now={new Date("2026-08-17T01:00:00Z")} />);

    expect(await screen.findByText(/발행 예정 시각\(한국 오전 7시 30분\) 이후에 나온 뉴스 2건은 제외했습니다/)).toBeTruthy();
    expect(screen.getByText("발행 예정 시각까지 수집된 관련 뉴스가 없습니다.")).toBeTruthy();
  });
});

import { describe, expect, it } from "vitest";

import type { ClosePoint, MarketDataPayload } from "../../api/marketData";
import { tradingReport } from "../trading/tradingFixture";
import { holdingCheck, portfolioNotes, trendOf } from "./checks";
import { addHolding, loadState, parseCsv, parseHolding, saveState, setManualPrice, STORAGE_KEY, toCsv, type Holding } from "./holdings";
import { addEvent, MAX_EVENTS, parseHistory, recordSnapshot, snapshotChanges, type DailySnapshot, type PortfolioEvent } from "./history";
import { valuePortfolio } from "./valuation";

const holding = (ticker: string, shares: number, avgCost: number, extra: Partial<Holding> = {}): Holding =>
  ({ ...(parseHolding({ ticker, shares, avgCost }) as { holding: Holding }).holding, ...extra });

const payload: MarketDataPayload = {
  schemaVersion: 1, generatedAt: "", expectedShardCount: 1, availableShards: [0], complete: true, quoteCount: 2,
  fx: { usdKrw: { pair: "USD/KRW", currency: "KRW", closes: [{ date: "2026-12-03", close: 1400 }, { date: "2026-12-04", close: 1450 }] } },
  quotes: [
    { ticker: "AAPL", name: "Apple", country: "US", assetType: "STOCK", currency: "USD", closes: [{ date: "2026-12-03", close: 100 }, { date: "2026-12-04", close: 110 }] },
    { ticker: "005930", name: "삼성전자", country: "KR", assetType: "STOCK", currency: "KRW", closes: [{ date: "2026-12-04", close: 60000 }] },
  ],
};

describe("보유 내역 입력", () => {
  it("validates input and tells US from Korean tickers", () => {
    expect(parseHolding({ ticker: " aapl ", shares: "10", avgCost: "1,234.5" })).toEqual({ holding: { ticker: "AAPL", market: "US", shares: 10, avgCost: 1234.5 } });
    expect(parseHolding({ ticker: "005930", shares: 3, avgCost: 70000 })).toMatchObject({ holding: { market: "KR" } });
    expect(parseHolding({ ticker: "AAPL", shares: 0, avgCost: 1 })).toHaveProperty("error");
    expect(parseHolding({ ticker: "AAPL", shares: 1, avgCost: 1, boughtAt: "2026/12/01" })).toHaveProperty("error");
    expect(parseHolding({ ticker: "AAPL", market: "JP", shares: 1, avgCost: 1 })).toHaveProperty("error");
  });

  it("merges the same ticker at the weighted average cost", () => {
    const merged = addHolding([holding("AAPL", 10, 100)], holding("AAPL", 30, 140));
    expect(merged).toEqual([{ ticker: "AAPL", market: "US", shares: 40, avgCost: 130 }]);
  });

  it("round-trips CSV and reports bad rows by line without guessing", () => {
    const csv = "﻿ticker,shares,avg_cost,market,note\nAAPL,10,100,,\"core, long\"\nbad row!,1,1,,\n005930,3,70000,KR,\nTSLA,-1,200,,\n";
    const result = parseCsv(csv);
    expect(result.holdings.map((item) => item.ticker)).toEqual(["AAPL", "005930"]);
    expect(result.holdings[0].note).toBe("core, long");
    expect(result.errors.map((error) => error.line)).toEqual([3, 5]);
    expect(parseCsv(toCsv(result.holdings)).holdings).toEqual(result.holdings);
    expect(parseCsv("symbol,qty\nAAPL,1").errors[0].reason).toContain("ticker");
  });

  it("stores under its own key and survives broken or missing storage", () => {
    const memory = new Map<string, string>();
    const storage = { getItem: (key: string) => memory.get(key) ?? null, setItem: (key: string, value: string) => void memory.set(key, value) };
    const state = {
      version: 1 as const, holdings: setManualPrice([holding("XYZQ", 2, 10)], "XYZQ", "US", 12), cashKrw: 5000,
      events: [{ at: "2026-12-05T01:00:00.000Z", kind: "추가" as const, ticker: "XYZQ", detail: "XYZQ 2주 @ 10" }],
      snapshots: [{ date: "2026-12-04", totalKrw: 34800, cashKrw: 5000, holdings: [{ ticker: "XYZQ", market: "US" as const, shares: 2, valueKrw: 34800, trend: "자료 부족" as const }] }],
    };
    expect(saveState(state, storage)).toBe(true);
    expect([...memory.keys()]).toEqual([STORAGE_KEY]);
    expect(loadState(storage)).toEqual(state);
    memory.set(STORAGE_KEY, "{broken");
    expect(loadState(storage).holdings).toEqual([]);
    expect(saveState(state, { setItem: () => { throw new Error("quota"); } })).toBe(false);
    expect(saveState(state, undefined)).toBe(false);
  });
});

describe("평가", () => {
  it("values US holdings in USD and KRW at the quote's own-day rate, Korean ones in KRW, and falls back to a typed price", () => {
    const valuation = valuePortfolio([holding("AAPL", 10, 100), holding("005930", 10, 70000), holding("XYZQ", 5, 10, { manualPrice: 20 }), holding("NOPE", 1, 1)], payload, 3_000_000);
    const [aapl, samsung, manual, missing] = valuation.rows;
    expect(aapl).toMatchObject({ price: 110, priceSource: "시세", priceDate: "2026-12-04", value: 1100, pnl: 100, valueKrw: 1_595_000 });
    expect(aapl.returnRate).toBeCloseTo(0.1);
    expect(samsung).toMatchObject({ value: 600_000, valueKrw: 600_000, pnl: -100_000 });
    expect(manual).toMatchObject({ price: 20, priceSource: "직접 입력", valueKrw: 100 * 1450 });
    expect(missing).toMatchObject({ price: null, value: null, weight: null });
    expect(valuation.totalKrw).toBe(1_595_000 + 600_000 + 145_000);
    expect(valuation.unvalued).toBe(1);
    expect(valuation.equityShare).toBeCloseTo(2_340_000 / 5_340_000);
  });
});

describe("점검", () => {
  const series = (values: number[]): ClosePoint[] => values.map((close, index) => ({ date: `2026-${String(Math.floor(index / 28) + 1).padStart(2, "0")}-${String((index % 28) + 1).padStart(2, "0")}`, close }));
  const rising = Array.from({ length: 220 }, (_, index) => 100 + index);

  it("reads the trend from the 20/50/200-day lines", () => {
    expect(trendOf(series(rising)).trend).toBe("상승 추세");
    expect(trendOf(series([...rising.slice(0, 219), 300])).trend).toBe("단기 조정");
    expect(trendOf(series([...rising.slice(0, 219), 250])).trend).toBe("추세 이탈");
    expect(trendOf(series([...rising].reverse())).trend).toBe("하락 추세");
    expect(trendOf(series(rising.slice(0, 100))).trend).toBe("자료 부족");
  });

  it("flags a broken trend, a loss, earnings, leadership and I1 membership", () => {
    const report = tradingReport();
    const row = valuePortfolio([holding("AVGO", 1, 200, { manualPrice: 170 })], null).rows[0];
    const check = holdingCheck(row, series([...rising.slice(0, 219), 250]), report, null);
    expect(check.trend).toBe("추세 이탈");
    expect(check.notes.map((note) => note.text)).toEqual([
      expect.stringContaining("50일선 아래"), "평균단가 대비 −15.0%입니다.", "실적 발표 예정 12/04(미국 날짜) 장 마감 후", expect.stringContaining("시장 리포트 대장주"),
    ]);
  });

  it("flags concentration, broken trends and a high stock share in a defensive market", () => {
    const valuation = valuePortfolio([holding("AAPL", 10, 100), holding("005930", 1, 70000)], payload, 100_000);
    const checks = [{ ticker: "AAPL", trend: "하락 추세" as const, notes: [] }, { ticker: "005930", trend: "상승 추세" as const, notes: [] }];
    const defensive = tradingReport({ summary: { ...tradingReport().summary, state: { state: "하락 추세", risk_level: "높음" } } });

    const notes = portfolioNotes(valuation, checks, defensive).map((note) => note.text);

    expect(notes[0]).toContain("AAPL 비중이 주식의 96.4%");
    expect(notes).toContain("추세가 꺾인 보유 종목: AAPL");
    expect(notes.at(-1)).toMatch(/^시장이 하락 추세\(신규 진입 ×0\.25\) 단계인데 주식 비중이 9\d\.\d%입니다\.$/);
    expect(portfolioNotes({ ...valuation, cashKrw: 0 }, [], defensive).at(-1)!.text).toContain("현금을 입력하면");
  });
});

describe("변경 이력", () => {
  const day = (date: string, holdings: Array<[string, number, string]>, cashKrw = 0): DailySnapshot => ({
    date, totalKrw: 1000, cashKrw, holdings: holdings.map(([ticker, shares, trend]) => ({ ticker, market: "US", shares, valueKrw: 500, trend: trend as DailySnapshot["holdings"][number]["trend"] })),
  });

  it("keeps one snapshot per price date, newest first", () => {
    const first = recordSnapshot([], day("2026-12-03", [["AAPL", 1, "상승 추세"]]));
    const second = recordSnapshot(first, day("2026-12-04", [["AAPL", 1, "상승 추세"]]));
    const replaced = recordSnapshot(second, { ...day("2026-12-03", [["AAPL", 2, "상승 추세"]]) });
    expect(replaced.map((item) => item.date)).toEqual(["2026-12-04", "2026-12-03"]);
    expect(replaced[1].holdings[0].shares).toBe(2);
  });

  it("names holdings in and out, share and trend changes, and cash", () => {
    const before = day("2026-12-03", [["AAPL", 1, "상승 추세"], ["MSFT", 3, "상승 추세"]]);
    const after = day("2026-12-04", [["AAPL", 2, "추세 이탈"], ["NVDA", 1, "자료 부족"]], 1000);
    expect(snapshotChanges(before, after)).toEqual(["AAPL 수량 1→2", "AAPL 추세 상승 추세→추세 이탈", "편입 NVDA", "편출 MSFT", "현금 변경"]);
    expect(snapshotChanges(undefined, after)).toEqual(["첫 기록"]);
    expect(snapshotChanges(before, { ...before, date: "2026-12-04" })).toEqual(["구성 변화 없음"]);
  });

  it("caps events and drops malformed stored history", () => {
    const many = Array.from({ length: MAX_EVENTS + 5 }, (_, index) => ({ at: `t${index}`, kind: "추가" as const, detail: "" }));
    expect(many.reduce((events, event) => addEvent(events, event), [] as PortfolioEvent[])).toHaveLength(MAX_EVENTS);
    expect(parseHistory({ events: [{ at: 1 }], snapshots: [{ date: "12/04", totalKrw: 1, holdings: [] }] })).toEqual({ events: [], snapshots: [] });
    expect(parseHistory({})).toEqual({ events: [], snapshots: [] });
  });
});

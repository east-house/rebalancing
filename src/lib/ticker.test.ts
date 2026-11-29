import { describe, expect, it } from "vitest";

import { parseRoute } from "../app/routes";
import { isIndexSymbol, standardTicker } from "./ticker";

describe("standardTicker", () => {
  it("uses the symbols brokerage apps use for indices and futures", () => {
    expect(["^GSPC", "^NDX", "^DJI", "^RUT", "^VIX", "CL=F", "GC=F"].map(standardTicker)).toEqual(["SPX", "NDX", "DJI", "RUT", "VIX", "WTI", "GC"]);
  });

  it("writes share classes with a dot and leaves ordinary tickers alone", () => {
    expect(standardTicker("BRK-B")).toBe("BRK.B");
    expect(standardTicker("bf.b")).toBe("BF.B");
    expect(standardTicker("AAPL")).toBe("AAPL");
    expect(standardTicker("HYG")).toBe("HYG");
  });

  it("recognises index symbols in either form", () => {
    expect(isIndexSymbol("^GSPC")).toBe(true);
    expect(isIndexSymbol("SPX")).toBe(true);
    expect(isIndexSymbol("CL=F")).toBe(false);
    expect(isIndexSymbol("AAPL")).toBe(false);
  });

  it("opens old ticker addresses on the common symbol", () => {
    expect(parseRoute("/stocks/%5EGSPC")).toEqual({ page: "stock", ticker: "SPX" });
    expect(parseRoute("/stocks/CL=F")).toEqual({ page: "stock", ticker: "WTI" });
  });
});

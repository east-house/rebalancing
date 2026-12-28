import { describe, expect, it, vi } from "vitest";
import { gzipSync } from "node:zlib";

import worker, { handleEtfResearch, handleHistory, handlePublishedReport, handleLatestQuotes } from "./index.js";

function request() {
  return new Request("https://portfolio.example/api/market-data/latest");
}

describe("latest quotes Worker API", () => {
  it("decodes the compressed R2 object for browser JSON parsing", async () => {
    const cache = {
      match: vi.fn().mockResolvedValue(undefined),
      put: vi.fn().mockResolvedValue(undefined),
    };
    const context = { waitUntil: vi.fn() };
    const payload = { schemaVersion: 1, quoteCount: 4067 };
    const env = {
      MARKET_DATA: {
        get: vi.fn().mockResolvedValue({
          body: gzipSync(JSON.stringify(payload)),
          httpEtag: '"quote-etag"',
          uploaded: new Date("2026-07-20T07:31:00Z"),
        }),
      },
    };

    const response = await handleLatestQuotes(request(), env, context, cache);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-encoding")).toBeNull();
    expect(response.headers.get("etag")).toBe('"quote-etag"');
    await expect(response.json()).resolves.toEqual(payload);
    expect(env.MARKET_DATA.get).toHaveBeenCalledWith(
      "market-data/latest/quotes/all.json.gz",
    );
    expect(context.waitUntil).toHaveBeenCalledTimes(1);
  });

  it("returns a clear service-unavailable response before the first run", async () => {
    const response = await handleLatestQuotes(
      request(),
      { MARKET_DATA: { get: vi.fn().mockResolvedValue(null) } },
      { waitUntil: vi.fn() },
      { match: vi.fn(), put: vi.fn() },
    );

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({
      error: expect.stringContaining("Run the collection workflow"),
    });
  });
});

describe("closing-price history Worker API", () => {
  it("returns a decoded one-year ticker history", async () => {
    const payload = {
      schemaVersion: 1,
      instrument: { ticker: "005930", country: "KR" },
      prices: [{ date: "2026-07-24", close: 91_000 }],
    };
    const env = {
      MARKET_DATA: {
        get: vi.fn().mockResolvedValue({
          body: gzipSync(JSON.stringify(payload)),
        }),
      },
    };

    const response = await handleHistory(
      new Request(
        "https://portfolio.example/api/market-data/history/KR/005930",
      ),
      env,
      { waitUntil: vi.fn() },
      "KR",
      "005930",
      { match: vi.fn(), put: vi.fn() },
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual(payload);
    expect(env.MARKET_DATA.get).toHaveBeenCalledWith(
      "market-data/history/KR/005930.json.gz",
    );
  });

  it("rejects path traversal before reading R2", async () => {
    const get = vi.fn();
    const response = await handleHistory(
      new Request("https://portfolio.example/api/market-data/history/KR/bad"),
      { MARKET_DATA: { get } },
      { waitUntil: vi.fn() },
      "KR",
      "../BAD",
      { match: vi.fn(), put: vi.fn() },
    );

    expect(response.status).toBe(400);
    expect(get).not.toHaveBeenCalled();
  });
});

describe("ETF research Worker API", () => {
  it("serves and decodes an immutable version bundle from R2", async () => {
    const payload = { schemaVersion: 1, dataVersion: "20260724.test", profiles: [] };
    const env = {
      MARKET_DATA: {
        get: vi.fn().mockResolvedValue({ body: gzipSync(JSON.stringify(payload)) }),
      },
      ASSETS: { fetch: vi.fn() },
    };
    const response = await handleEtfResearch(
      new Request("https://portfolio.example/api/etf-research/versions/20260724.test/analysis"),
      env,
      { waitUntil: vi.fn() },
      "etf-research/versions/20260724.test/analysis.json.gz",
      "/data/etf-research-analysis.json",
      true,
      true,
      { match: vi.fn(), put: vi.fn() },
    );
    await expect(response.json()).resolves.toEqual(payload);
    expect(response.headers.get("cache-control")).toContain("immutable");
  });

  it("falls back to the bundled static snapshot when R2 is empty", async () => {
    const fallback = new Response(JSON.stringify({ dataVersion: "static" }));
    const env = {
      MARKET_DATA: { get: vi.fn().mockResolvedValue(null) },
      ASSETS: { fetch: vi.fn().mockResolvedValue(fallback) },
    };
    const response = await handleEtfResearch(
      new Request("https://portfolio.example/api/etf-research/manifest"),
      env,
      {},
      "etf-research/latest/manifest.json",
      "/data/etf-research-manifest.json",
      false,
      false,
      { match: vi.fn(), put: vi.fn() },
    );
    await expect(response.json()).resolves.toEqual({ dataVersion: "static" });
    expect(env.ASSETS.fetch).toHaveBeenCalledTimes(1);
  });
});

describe("swing account Worker API", () => {
  const env = (objects) => ({
    MARKET_DATA: { get: vi.fn().mockImplementation(async (key) => (key in objects ? { body: JSON.stringify(objects[key]) } : null)) },
    ASSETS: { fetch: vi.fn() },
  });

  it("serves the account and one session from the swing publication", async () => {
    const manifest = { releaseId: "r1", objects: {
      "swing-reports/index.json": { key: "report-publications/swing/objects/a" },
      "swing-reports/sessions/2026-12-07.json": { key: "report-publications/swing/objects/b" },
    } };
    const store = env({ "report-publications/swing/current.json": manifest,
      "report-publications/swing/objects/a": { cash: 1 }, "report-publications/swing/objects/b": { date: "2026-12-07" } });
    const worker = (await import("./index.js")).default;
    const account = await worker.fetch(new Request("https://portfolio.example/api/swing-reports"), store, { waitUntil: vi.fn() });
    await expect(account.json()).resolves.toEqual({ cash: 1 });
    const session = await worker.fetch(new Request("https://portfolio.example/api/swing-reports/2026-12-07"), store, { waitUntil: vi.fn() });
    await expect(session.json()).resolves.toEqual({ date: "2026-12-07" });
  });

  it("rejects an invalid session date before reading R2", async () => {
    const store = env({});
    const worker = (await import("./index.js")).default;
    const response = await worker.fetch(new Request("https://portfolio.example/api/swing-reports/2026-02-30"), store, {});
    expect(response.status).toBe(400);
    expect(store.MARKET_DATA.get).not.toHaveBeenCalled();
  });
});

describe("market report Worker API", () => {
  it("serves the dated market report from R2", async () => {
    const payload = {
      schemaVersion: 1,
      displayDate: "2026-08-17",
      marketDate: "2026-08-14",
    };
    const env = {
      MARKET_DATA: {
        get: vi.fn().mockImplementation(async (key) => key.endsWith("/current.json") ? null : { body: JSON.stringify(payload) }),
      },
      ASSETS: { fetch: vi.fn() },
    };
    const worker = (await import("./index.js")).default;
    const response = await worker.fetch(
      new Request("https://portfolio.example/api/market-reports/2026-08-17"),
      env,
      { waitUntil: vi.fn() },
    );

    await expect(response.json()).resolves.toEqual(payload);
    expect(env.MARKET_DATA.get).toHaveBeenCalledWith(
      "market-reports/2026-08-17.json",
    );
  });

  it("rejects an invalid report date before reading R2", async () => {
    const get = vi.fn();
    const worker = (await import("./index.js")).default;
    const response = await worker.fetch(
      new Request("https://portfolio.example/api/market-reports/not-a-date"),
      { MARKET_DATA: { get } },
      {},
    );

    expect(response.status).toBe(400);
    expect(get).not.toHaveBeenCalled();
  });

  it("serves the market dashboard image from R2", async () => {
    const image = new Uint8Array([137, 80, 78, 71]);
    const env = {
      MARKET_DATA: {
        get: vi.fn().mockImplementation(async (key) => key.endsWith("/current.json") ? null : { body: image }),
      },
      ASSETS: { fetch: vi.fn() },
    };
    const worker = (await import("./index.js")).default;
    const response = await worker.fetch(
      new Request("https://portfolio.example/api/market-reports/2026-08-17/dashboard"),
      env,
      {},
    );

    expect(response.headers.get("content-type")).toBe("image/png");
    expect(env.MARKET_DATA.get).toHaveBeenCalledWith("market-reports/2026-08-17.png");
    expect(Array.from(new Uint8Array(await response.arrayBuffer()))).toEqual(Array.from(image));
  });
});

describe("portfolio report Worker API", () => {
  it("serves I2/S1 strategy inputs beside portfolio reports only", async () => {
    const worker = (await import("./index.js")).default;
    const manifest = { releaseId: "r1", objects: { "portfolio-reports/strategy-inputs/2026-09-14.json": { key: "obj/abc", contentType: "application/json" } } };
    const get = vi.fn(async (key) => key.endsWith("/current.json") ? { body: JSON.stringify(manifest) } : { body: JSON.stringify({ schema_version: 1 }) });
    const response = await worker.fetch(new Request("https://example.com/api/portfolio-reports/2026-09-14/strategy-inputs"), { MARKET_DATA: { get } }, {});
    expect(response.status).toBe(200);
    expect(get).toHaveBeenCalledWith("obj/abc");
    const rejected = await worker.fetch(new Request("https://example.com/api/market-reports/2026-09-14/strategy-inputs"), { MARKET_DATA: { get } }, {});
    expect(rejected.status).toBe(400);
    const dashboard = await worker.fetch(new Request("https://example.com/api/portfolio-reports/2026-09-14/dashboard"), { MARKET_DATA: { get } }, {});
    expect(dashboard.status).toBe(400);
  });

  it("serves the BIL cash quote beside portfolio reports only", async () => {
    const worker = (await import("./index.js")).default;
    const manifest = { releaseId: "r1", objects: { "portfolio-reports/cash-quotes/2026-09-14.json": { key: "obj/cash", contentType: "application/json" } } };
    const get = vi.fn(async (key) => key.endsWith("/current.json") ? { body: JSON.stringify(manifest) } : { body: JSON.stringify({ schema_version: 1 }) });
    const response = await worker.fetch(new Request("https://example.com/api/portfolio-reports/2026-09-14/cash-quote"), { MARKET_DATA: { get } }, {});
    expect(response.status).toBe(200);
    expect(get).toHaveBeenCalledWith("obj/cash");
    const rejected = await worker.fetch(new Request("https://example.com/api/trading-test-reports/2026-09-14/cash-quote"), { MARKET_DATA: { get } }, {});
    expect(rejected.status).toBe(400);
  });

  it("serves the SPYM core quote beside portfolio reports only", async () => {
    const worker = (await import("./index.js")).default;
    const manifest = { releaseId: "r1", objects: { "portfolio-reports/core-quotes/2026-09-14.json": { key: "obj/core", contentType: "application/json" } } };
    const get = vi.fn(async (key) => key.endsWith("/current.json") ? { body: JSON.stringify(manifest) } : { body: JSON.stringify({ schema_version: 1 }) });
    const response = await worker.fetch(new Request("https://example.com/api/portfolio-reports/2026-09-14/core-quote"), { MARKET_DATA: { get } }, {});
    expect(response.status).toBe(200);
    expect(get).toHaveBeenCalledWith("obj/core");
    const rejected = await worker.fetch(new Request("https://example.com/api/market-reports/2026-09-14/core-quote"), { MARKET_DATA: { get } }, {});
    expect(rejected.status).toBe(400);
  });

  it("serves the shared C1 account beside portfolio reports only", async () => {
    const worker = (await import("./index.js")).default;
    const manifest = { releaseId: "r1", objects: { "portfolio-reports/c1-account.json": { key: "obj/c1", contentType: "application/json" } } };
    const get = vi.fn(async (key) => key.endsWith("/current.json") ? { body: JSON.stringify(manifest) } : { body: JSON.stringify({ strategy: "c1" }) });
    const response = await worker.fetch(new Request("https://example.com/api/portfolio-reports/c1-account"), { MARKET_DATA: { get } }, {});
    expect(response.status).toBe(200);
    expect(get).toHaveBeenCalledWith("obj/c1");
    const rejected = await worker.fetch(new Request("https://example.com/api/market-reports/c1-account"), { MARKET_DATA: { get } }, {});
    expect(rejected.status).toBe(400);
  });

  it("uses the independent evening publication and exposes its schedule", async () => {
    const worker = (await import("./index.js")).default;
    const manifest = { releaseId: "evening", objects: {}, jobs: { "2026-09-14": { status: "running" } } };
    const get = vi.fn(async () => ({ body: JSON.stringify(manifest) }));
    const response = await worker.fetch(new Request("https://example.com/api/portfolio-reports/status"), { MARKET_DATA: { get } }, {});
    const body = await response.json();
    expect(body.schedule.time).toBe("19:00");
    expect(body.jobs["2026-09-14"].status).toBe("running");
    expect(get).toHaveBeenCalledWith("report-publications/portfolio/current.json");
    expect(get).not.toHaveBeenCalledWith("report-publications/morning/current.json");
  });
  it("preserves the morning archive until the evening archive is initialized", async () => {
    const worker = (await import("./index.js")).default;
    const get = vi.fn(async key => key.includes("/portfolio/current") ? null : ({ body: JSON.stringify(key.includes("current.json") ? { releaseId: "old", objects: { "portfolio-reports/latest.json": { key: "frozen-old" } } } : { report_date_kst: "2026-09-11" }) }));
    const response = await worker.fetch(new Request("https://example.com/api/portfolio-reports/latest?release=old"), { MARKET_DATA: { get } }, {});
    expect(response.status).toBe(200);
    expect((await response.json()).report_date_kst).toBe("2026-09-11");
    expect(get).toHaveBeenLastCalledWith("frozen-old");
  });
  it("serves the latest portfolio decision payload from R2", async () => {
    const payload = { schema_version: 1, report_date_kst: "2026-08-17" };
    const env = {
      MARKET_DATA: {
        get: vi.fn().mockImplementation(async (key) => key.endsWith("/current.json") ? null : { body: JSON.stringify(payload) }),
      },
      ASSETS: { fetch: vi.fn() },
    };
    const worker = (await import("./index.js")).default;
    const response = await worker.fetch(
      new Request("https://portfolio.example/api/portfolio-reports/latest"),
      env,
      { waitUntil: vi.fn() },
    );

    await expect(response.json()).resolves.toEqual(payload);
    expect(response.headers.get("cache-control")).toContain("s-maxage=60");
    expect(env.MARKET_DATA.get).toHaveBeenCalledWith("portfolio-reports/latest.json");
  });
});

describe("trading-test report Worker API", () => {
  it("serves the dated IRCS paper-account report from R2", async () => {
    const payload = { schemaVersion: 1, reportDate: "2026-08-27", marketDate: "2026-08-26" };
    const env = {
      MARKET_DATA: { get: vi.fn().mockImplementation(async (key) => key.endsWith("/current.json") ? null : { body: JSON.stringify(payload) }) },
      ASSETS: { fetch: vi.fn() },
    };
    const worker = (await import("./index.js")).default;
    const response = await worker.fetch(
      new Request("https://portfolio.example/api/trading-test-reports/2026-08-27"),
      env,
      { waitUntil: vi.fn() },
    );
    await expect(response.json()).resolves.toEqual(payload);
    expect(env.MARKET_DATA.get).toHaveBeenCalledWith(
      "trading-test-reports/reports/2026-08-27.json",
    );
  });

  it("rejects an invalid trading-test report date", async () => {
    const get = vi.fn();
    const worker = (await import("./index.js")).default;
    const response = await worker.fetch(
      new Request("https://portfolio.example/api/trading-test-reports/bad-date"),
      { MARKET_DATA: { get } },
      {},
    );
    expect(response.status).toBe(400);
    expect(get).not.toHaveBeenCalled();
  });
});

describe("committed report releases", () => {
  const manifest = { releaseId: "abc", objects: {
    "market-reports/2026-09-09.json": { key: "report-publications/morning/objects/digest", contentType: "application/json" },
  }, jobs: {} };

  it("reads only the committed version and identifies its release", async () => {
    const worker = (await import("./index.js")).default;
    const get = vi.fn(async (key) => ({ body: JSON.stringify(key.endsWith("current.json") ? manifest : { displayDate: "2026-09-09" }) }));
    const response = await worker.fetch(new Request("https://example.com/api/market-reports/2026-09-09?release=abc"), { MARKET_DATA: { get } }, {});
    expect(response.status).toBe(200);
    expect(response.headers.get("x-report-release")).toBe("abc");
    expect(response.headers.get("cache-control")).not.toContain("immutable");
    expect(get).toHaveBeenLastCalledWith("report-publications/morning/objects/digest");
  });

  it("rejects a mixed-release request", async () => {
    const worker = (await import("./index.js")).default;
    const get = vi.fn(async () => ({ body: JSON.stringify(manifest) }));
    const response = await worker.fetch(new Request("https://example.com/api/market-reports/2026-09-09?release=old"), { MARKET_DATA: { get } }, {});
    expect(response.status).toBe(409);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("does not conceal production storage failures with static data", async () => {
    const worker = (await import("./index.js")).default;
    const fallback = vi.fn();
    const response = await worker.fetch(new Request("https://example.com/api/portfolio-reports/latest"), {
      MARKET_DATA: { get: vi.fn().mockRejectedValue(new Error("outage")) }, ASSETS: { fetch: fallback },
    }, {});
    expect(response.status).toBe(502);
    expect(fallback).not.toHaveBeenCalled();
  });

  it.each(["2026-02-30", "2026-13-01", "state/latest.json"])("rejects invalid/private report path %s", async (path) => {
    const worker = (await import("./index.js")).default;
    const get = vi.fn();
    const response = await worker.fetch(new Request(`https://example.com/api/trading-test-reports/${path}`), { MARKET_DATA: { get } }, {});
    expect(response.status).toBe(400);
    expect(get).not.toHaveBeenCalled();
  });
});

describe("report edge cache", () => {
  const manifest = { releaseId: "abc", objects: {
    "market-reports/2026-09-09.json": { key: "report-publications/morning/objects/digest", contentType: "application/json" },
  }, jobs: { "2026-09-09": { status: "published" } } };

  function memoryCache() {
    const store = new Map();
    return {
      store,
      match: vi.fn(async (req) => store.get(req.url)?.clone()),
      put: vi.fn(async (req, res) => { store.set(req.url, res.clone()); }),
    };
  }

  function bucket() {
    return { get: vi.fn(async (key) => ({ body: JSON.stringify(key.endsWith("current.json") ? manifest : { displayDate: "2026-09-09" }), httpEtag: '"e1"' })) };
  }

  it("reuses the cached pointer and immutable object instead of reading R2 again", async () => {
    const cache = memoryCache();
    const env = { MARKET_DATA: bucket() };
    const url = "https://example.com/api/market-reports/2026-09-09?release=abc";
    const first = await handlePublishedReport(new Request(url), env, {}, cache);
    await expect(first.json()).resolves.toEqual({ displayDate: "2026-09-09" });
    expect(env.MARKET_DATA.get).toHaveBeenCalledTimes(2);

    const second = await handlePublishedReport(new Request(url), env, {}, cache);
    await expect(second.json()).resolves.toEqual({ displayDate: "2026-09-09" });
    expect(second.headers.get("x-report-release")).toBe("abc");
    expect(second.headers.get("etag")).toBe('"e1"');
    expect(env.MARKET_DATA.get).toHaveBeenCalledTimes(2);
    expect([...cache.store.keys()]).toEqual([
      "https://example.com/__report-cache/decoded-json-v2/pointer/morning",
      "https://example.com/__report-cache/decoded-json-v2/object/report-publications/morning/objects/digest",
    ]);
    expect(cache.store.get("https://example.com/__report-cache/decoded-json-v2/pointer/morning").headers.get("cache-control")).toBe("public, max-age=30");
  });

  it("always reads the live pointer for publication status", async () => {
    const cache = memoryCache();
    const env = { MARKET_DATA: bucket() };
    await handlePublishedReport(new Request("https://example.com/api/portfolio-reports/status"), env, {}, cache);
    await handlePublishedReport(new Request("https://example.com/api/portfolio-reports/status"), env, {}, cache);
    expect(env.MARKET_DATA.get).toHaveBeenCalledTimes(2);
    expect(cache.match).not.toHaveBeenCalled();
  });

  it("does not cache legacy objects that are not content-addressed", async () => {
    const cache = memoryCache();
    const env = { MARKET_DATA: { get: vi.fn(async (key) => key.endsWith("current.json") ? null : { body: "{}" }) } };
    await handlePublishedReport(new Request("https://example.com/api/market-reports/2026-08-17"), env, {}, cache);
    await handlePublishedReport(new Request("https://example.com/api/market-reports/2026-08-17"), env, {}, cache);
    expect(env.MARKET_DATA.get).toHaveBeenCalledTimes(4);
    expect(cache.store.size).toBe(0);
  });
});

describe("pages without a static file", () => {
  function assets() {
    const served = [];
    return {
      served,
      ASSETS: {
        fetch: vi.fn(async (req) => {
          const path = new URL(req.url).pathname;
          served.push(path);
          if (path === "/") return new Response("<html>app shell</html>", { headers: { "content-type": "text/html" } });
          if (path === "/404") return new Response("<html>not found</html>", { headers: { "content-type": "text/html" } });
          return new Response("missing", { status: 404 });
        }),
      },
    };
  }

  it("answers an unknown path with the 404 page and status 404", async () => {
    const env = assets();
    const response = await worker.fetch(new Request("https://tm-reports.com/no-such-page"), env, {});
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("<html>not found</html>");
    expect(response.headers.get("X-Robots-Tag")).toBe("noindex");
  });

  it("serves the app shell for a site page drawn only in the browser, kept out of search", async () => {
    const env = assets();
    const response = await worker.fetch(new Request("https://tm-reports.com/trading/2026-12-04"), env, {});
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("<html>app shell</html>");
    expect(response.headers.get("X-Robots-Tag")).toBe("noindex");
  });

  it("passes existing files through untouched", async () => {
    const env = { ASSETS: { fetch: vi.fn(async () => new Response("guide", { status: 200 })) } };
    const response = await worker.fetch(new Request("https://tm-reports.com/guide/vr-method"), env, {});
    expect(response.status).toBe(200);
    expect(response.headers.get("X-Robots-Tag")).toBeNull();
  });
});

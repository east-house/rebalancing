import { describe, expect, it } from "vitest";

import { pruneCandidates, referencedKeys, type StoredObject } from "./pruneCandidates";

const DAY = 86_400_000;
const now = Date.parse("2026-12-09T00:00:00Z");
const obj = (key: string, ageDays: number, size = 100): StoredObject => ({ key, size, uploaded: new Date(now - ageDays * DAY) });

const manifests = {
  morning: { objects: { "a.json": { key: "report-publications/morning/objects/aaa" } } },
  trading: { objects: { "b.json": { key: "report-publications/trading/objects/bbb" } } },
};

describe("referencedKeys", () => {
  it("collects every object key that a product's current manifest points to", () => {
    expect([...referencedKeys(manifests)].sort()).toEqual(["report-publications/morning/objects/aaa", "report-publications/trading/objects/bbb"]);
  });
});

describe("pruneCandidates", () => {
  const objects = [
    obj("report-publications/morning/objects/aaa", 30), // in use
    obj("report-publications/morning/objects/old", 30, 500), // superseded
    obj("report-publications/trading/objects/new", 2), // superseded but possibly an in-flight publication
    obj("report-publications/morning/current.json", 1),
    obj("report-publications/morning/releases/r1.json", 200),
    obj("price-diagnostics/raw/x.parquet", 20, 300),
    obj("market-data/history/SPY.json", 100),
  ];

  it("selects only superseded publication objects older than the safety window", () => {
    const picked = pruneCandidates(objects, manifests, { now, minAgeDays: 7, diagnostics: false });
    expect(picked.map((o) => o.key)).toEqual(["report-publications/morning/objects/old"]);
  });

  it("adds the retired price-diagnostics folder only when asked", () => {
    const picked = pruneCandidates(objects, manifests, { now, minAgeDays: 7, diagnostics: true });
    expect(picked.map((o) => o.key)).toEqual(["report-publications/morning/objects/old", "price-diagnostics/raw/x.parquet"]);
  });

  it("never selects anything when no manifest could be read", () => {
    expect(pruneCandidates(objects, {}, { now, minAgeDays: 7, diagnostics: true })).toEqual([]);
  });
});

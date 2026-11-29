import { describe, expect, it } from "vitest";

import { parseRoute } from "../app/routes";
import { FEATURED_GUIDES } from "./featuredGuides";
import { findGuide, GUIDES } from "./guides";

describe("guide content", () => {
  it("has unique slugs and at least 20 articles", () => {
    const slugs = GUIDES.map((guide) => guide.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    expect(GUIDES.length).toBeGreaterThanOrEqual(20);
  });

  it("links only to pages that exist", () => {
    for (const guide of GUIDES) {
      for (const link of guide.related) {
        const path = link.href.split("?")[0];
        const route = parseRoute(path);
        expect(route.page, `${guide.slug} → ${link.href}`).not.toBe("home");
        if (route.page === "guide") expect(findGuide(route.slug), `${guide.slug} → ${link.href}`).toBeDefined();
      }
    }
  });

  it("keeps each category together in reading order", () => {
    const categories = GUIDES.map((guide) => guide.category);
    const firstSeen = [...new Set(categories)];
    expect(categories).toEqual(firstSeen.flatMap((category) => categories.filter((value) => value === category)));
  });

  it("never states a schedule as a guarantee", () => {
    const text = JSON.stringify(GUIDES);
    expect(text).not.toMatch(/반드시 (게시|생성)|정확히 \d+시에 (게시|생성)/);
  });

  it("home page cards match the first guides in list order", () => {
    const expected = GUIDES.slice(0, FEATURED_GUIDES.length).map(({ slug, category, title, description }) => ({ slug, category, title, description }));
    expect(FEATURED_GUIDES).toEqual(expected);
  });
});

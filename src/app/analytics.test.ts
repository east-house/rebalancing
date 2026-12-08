import { beforeEach, describe, expect, it } from "vitest";

import { BEACON_SRC, INTERNAL_KEY, isInternalVisitor, shouldTrack, startAnalytics } from "./analytics";

describe("internal visitor flag", () => {
  beforeEach(() => localStorage.clear());

  it("?internal=1 marks this browser as the operator's and ?internal=0 clears it", () => {
    expect(isInternalVisitor("?internal=1", localStorage)).toBe(true);
    expect(localStorage.getItem(INTERNAL_KEY)).toBe("1");
    expect(isInternalVisitor("", localStorage)).toBe(true); // remembered on later visits
    expect(isInternalVisitor("?internal=0", localStorage)).toBe(false);
    expect(localStorage.getItem(INTERNAL_KEY)).toBeNull();
  });
});

describe("shouldTrack", () => {
  const base = { token: "abc", hostname: "tm-reports.com", internal: false };

  it("tracks visitors on the production host only", () => {
    expect(shouldTrack(base)).toBe(true);
    expect(shouldTrack({ ...base, hostname: "www.tm-reports.com" })).toBe(true);
    expect(shouldTrack({ ...base, hostname: "localhost" })).toBe(false);
    expect(shouldTrack({ ...base, hostname: "cloud-pages.example.workers.dev" })).toBe(false);
  });

  it("does not track the operator or a build without a token", () => {
    expect(shouldTrack({ ...base, internal: true })).toBe(false);
    expect(shouldTrack({ ...base, token: "" })).toBe(false);
  });
});

describe("startAnalytics", () => {
  beforeEach(() => {
    localStorage.clear();
    document.head.innerHTML = "";
  });

  const page = (search = "") => ({ location: { hostname: "tm-reports.com", search }, localStorage, document });

  it("adds the Cloudflare beacon once, in single-page-app mode", () => {
    startAnalytics(page(), "abc");
    startAnalytics(page(), "abc");
    const scripts = document.head.querySelectorAll(`script[src="${BEACON_SRC}"]`);
    expect(scripts).toHaveLength(1);
    expect(JSON.parse(scripts[0]!.getAttribute("data-cf-beacon")!)).toEqual({ token: "abc", spa: true });
  });

  it("adds nothing in a browser marked as the operator's", () => {
    startAnalytics(page("?internal=1"), "abc");
    expect(document.head.querySelector("script")).toBeNull();
  });
});

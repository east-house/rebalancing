import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

import SectionSidebar, { SIDEBAR_GROUPS_STORAGE_KEY, SIDEBAR_STORAGE_KEY } from "./SectionSidebar";

const GROUPS = [
  { items: [{ href: "/stocks", label: "전체" }, { href: "/watchlist", label: "관심 종목" }] },
  { title: "섹터", items: [{ href: "/sectors/tech", label: "기술" }, { href: "/sectors/energy", label: "에너지" }] },
  { title: "비어 있음", items: [] },
];

function stubDesktop(matches: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches, media: query, addEventListener() {}, removeEventListener() {} }));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  delete document.documentElement.dataset.sidebar;
  window.localStorage.clear();
  window.history.replaceState({}, "", "/");
});

describe("SectionSidebar", () => {
  it("marks the link for the current path and skips empty groups", () => {
    window.history.replaceState({}, "", "/watchlist");
    render(<SectionSidebar label="종목·ETF" groups={GROUPS} />);
    const nav = screen.getByRole("navigation", { name: "종목·ETF 메뉴" });
    expect(within(nav).getByRole("link", { name: "관심 종목" }).getAttribute("aria-current")).toBe("page");
    expect(within(nav).getByRole("link", { name: "전체" }).getAttribute("aria-current")).toBeNull();
    expect(screen.queryByRole("list", { name: "비어 있음" })).toBeNull();
  });

  it("opens and closes the link panel on phones without touching the saved preference", () => {
    stubDesktop(false);
    render(<SectionSidebar label="시장" groups={GROUPS} />);
    const toggle = screen.getByRole("button", { name: /시장/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(screen.getByRole("complementary", { name: "시장" }).dataset.open).toBe("true");
    expect(window.localStorage.getItem(SIDEBAR_STORAGE_KEY)).toBeNull();
  });

  it("folds on desktop and remembers it for the next page", () => {
    stubDesktop(true);
    render(<SectionSidebar label="투자 가이드" groups={GROUPS} />);
    fireEvent.click(screen.getByRole("button", { name: /투자 가이드/ }));
    expect(document.documentElement.dataset.sidebar).toBe("collapsed");
    expect(window.localStorage.getItem(SIDEBAR_STORAGE_KEY)).toBe("collapsed");
    fireEvent.click(screen.getByRole("button", { name: /투자 가이드/ }));
    expect(document.documentElement.dataset.sidebar).toBeUndefined();
    expect(window.localStorage.getItem(SIDEBAR_STORAGE_KEY)).toBeNull();
  });

  it("folds a sub-menu on click and keeps it folded on the next page", () => {
    render(<SectionSidebar label="종목·ETF" groups={GROUPS} />);
    const heading = screen.getByRole("button", { name: /섹터/ });
    expect(heading.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(heading);
    expect(heading.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("link", { name: "기술" })).toBeNull();
    expect(JSON.parse(window.localStorage.getItem(SIDEBAR_GROUPS_STORAGE_KEY) ?? "[]")).toEqual(["종목·ETF/섹터"]);

    cleanup();
    render(<SectionSidebar label="종목·ETF" groups={GROUPS} />);
    expect(screen.getByRole("button", { name: /섹터/ }).getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: /섹터/ }));
    expect(screen.getByRole("link", { name: "기술" })).toBeTruthy();
    expect(window.localStorage.getItem(SIDEBAR_GROUPS_STORAGE_KEY)).toBeNull();
  });

  it("keeps the sub-menu holding the current page open even if it was folded", () => {
    window.localStorage.setItem(SIDEBAR_GROUPS_STORAGE_KEY, JSON.stringify(["종목·ETF/섹터"]));
    window.history.replaceState({}, "", "/sectors/energy");
    render(<SectionSidebar label="종목·ETF" groups={GROUPS} />);
    expect(screen.getByRole("link", { name: "에너지" }).getAttribute("aria-current")).toBe("page");
  });
});

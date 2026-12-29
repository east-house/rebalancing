// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import SiteFooter from "./SiteFooter";

afterEach(cleanup);

describe("SiteFooter", () => {
  it("keeps every page link when the links are grouped", () => {
    render(<SiteFooter />);

    const nav = screen.getByRole("navigation", { name: "사이트 하단 메뉴" });
    const hrefs = within(nav).getAllByRole("link").map((link) => link.getAttribute("href"));

    expect(hrefs).toEqual([
      "/market", "/trading", "/portfolio-report", "/stocks", "/calendar",
      "/tools", "/guide", "/guide/glossary",
      "/about", "/privacy", "/terms", "/contact",
    ]);
  });
});

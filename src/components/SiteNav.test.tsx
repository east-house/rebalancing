import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";

import { BottomTabs } from "./SiteNav";

it("keeps five phone tabs and opens the other sections from 더보기", () => {
  render(<BottomTabs current="home" />);
  const bar = screen.getByRole("navigation", { name: "하단 메뉴" });
  expect(within(bar).getAllByRole("link").map((link) => link.textContent)).toEqual(["홈", "시장", "매매", "포트폴리오"]);
  const more = within(bar).getByRole("button", { name: "더보기" });
  fireEvent.click(more);
  expect(within(screen.getByRole("list", { name: "더보기 메뉴" })).getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual(["/stocks", "/tools", "/guide", "/calendar"]);
  fireEvent.keyDown(document, { key: "Escape" });
  expect(more.getAttribute("aria-expanded")).toBe("false");
});

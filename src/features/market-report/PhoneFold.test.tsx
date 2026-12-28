import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import PhoneFold from "./PhoneFold";

it("opens from its button and from a link to an anchor inside, not from other links", () => {
  render(<><a href="#other">다른 곳</a><a href="#inside">안쪽</a><p id="other" /><PhoneFold title="전일 시장"><p id="inside">내용</p></PhoneFold></>);
  const toggle = screen.getByRole("button", { name: /전일 시장/ });
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(screen.getByText("다른 곳"));
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(screen.getByText("안쪽"));
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  fireEvent.click(toggle);
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
});

it("opens and scrolls to the anchor the page was opened with", () => {
  const scroll = vi.fn();
  Element.prototype.scrollIntoView = scroll;
  window.history.replaceState(null, "", "#deep");
  try {
    render(<PhoneFold title="경제 배경"><p id="deep">내용</p></PhoneFold>);
    expect(screen.getByRole("button", { name: /경제 배경/ }).getAttribute("aria-expanded")).toBe("true");
    expect(scroll).toHaveBeenCalledTimes(1);
  } finally {
    window.history.replaceState(null, "", "/");
  }
});

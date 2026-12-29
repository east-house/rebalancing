// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import RecentRows from "./RecentRows";

afterEach(cleanup);

const numbers = (count: number) => Array.from({ length: count }, (_, index) => index + 1);
const show = (count: number) => render(
  <RecentRows items={numbers(count)} noun="체결">{(rows) => <p data-testid="rows">{rows.join(",")}</p>}</RecentRows>,
);
const rows = () => screen.getByTestId("rows").textContent;

describe("RecentRows", () => {
  it("shows the newest five first and opens and closes the rest", () => {
    show(7);
    expect(rows()).toBe("7,6,5,4,3");

    fireEvent.click(screen.getByRole("button", { name: "체결 7건 모두 보기" }));
    expect(rows()).toBe("7,6,5,4,3,2,1");

    fireEvent.click(screen.getByRole("button", { name: "최근 5건만 보기" }));
    expect(rows()).toBe("7,6,5,4,3");
  });

  it("has no button when nothing is hidden", () => {
    show(5);
    expect(rows()).toBe("5,4,3,2,1");
    expect(screen.queryByRole("button")).toBeNull();
  });
});

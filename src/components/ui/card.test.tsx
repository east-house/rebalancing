// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { Card } from "./card";

afterEach(cleanup);

describe("Card", () => {
  it("is a ruled reading section unless it is a panel to operate", () => {
    render(<><Card aria-label="읽는 글" /><Card aria-label="계산기" variant="panel" className="flex" /></>);

    expect(screen.getByRole("region", { name: "읽는 글" }).className).toBe("sheet");
    expect(screen.getByRole("region", { name: "계산기" }).className).toBe("panel flex");
  });
});

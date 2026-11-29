import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Table, TBody, Td, Th, THead, Tr } from "./table";

describe("Table stack mode", () => {
  it("copies column headers onto body cells so phone cards can label them", () => {
    const { container } = render(<Table stack><THead><Tr><Th>종목</Th><Th>선정</Th><Th>기록</Th></Tr></THead>
      <TBody><Tr><Td>AMD</Td><Td>5회</Td><Td>2026-11-20</Td></Tr><Tr><Td colSpan={2}>현금</Td><Td>$10</Td></Tr></TBody></Table>);
    const cells = [...container.querySelectorAll("tbody td")].map((cell) => cell.getAttribute("data-label"));
    expect(cells).toEqual(["종목", "선정", "기록", "종목", "기록"]);
    expect(container.querySelector(".table-stack")).not.toBeNull();
  });

  it("leaves ordinary tables unlabelled", () => {
    const { container } = render(<Table><TBody><Tr><Td>1</Td></Tr></TBody></Table>);
    expect(container.querySelector("td")?.hasAttribute("data-label")).toBe(false);
    expect(container.querySelector(".table-stack")).toBeNull();
  });
});

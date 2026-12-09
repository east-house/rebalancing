import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { PAGE_NOTES, type PageNoteKey } from "../content/pageNotes";
import PageNotes from "./PageNotes";

describe("PageNotes", () => {
  it.each(Object.keys(PAGE_NOTES) as PageNoteKey[])("renders the %s explanation with every section heading", (kind) => {
    render(<PageNotes kind={kind} />);
    expect(screen.getByRole("heading", { level: 2, name: PAGE_NOTES[kind].title })).toBeTruthy();
    for (const section of PAGE_NOTES[kind].sections) expect(screen.getByRole("heading", { level: 3, name: section.heading })).toBeTruthy();
  });

  it("gives every page at least 600 characters of explanation", () => {
    for (const note of Object.values(PAGE_NOTES)) {
      const length = note.sections.flatMap((s) => [...(s.paragraphs ?? []), ...(s.items ?? [])]).join("").length;
      expect(length).toBeGreaterThan(600);
    }
  });
});

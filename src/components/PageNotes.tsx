import { PAGE_NOTES, type PageNoteKey } from "../content/pageNotes";
import { Card, CardHeader, CardTitle } from "./ui/card";

/** How the page works and what it leaves out, written out for readers (and for the static HTML). */
export default function PageNotes({ kind }: { kind: PageNoteKey }) {
  const note = PAGE_NOTES[kind];
  return (
    <Card aria-labelledby={`notes-${kind}`}>
      <CardHeader><CardTitle id={`notes-${kind}`}>{note.title}</CardTitle></CardHeader>
      <div className="flex flex-col gap-4 text-sm leading-relaxed">
        {note.sections.map((section) => (
          <section key={section.heading} className="flex flex-col gap-1.5">
            <h3 className="m-0 text-sm font-bold">{section.heading}</h3>
            {section.paragraphs?.map((text) => <p key={text} className="m-0">{text}</p>)}
            {section.items && <ul className="m-0 flex list-disc flex-col gap-1 pl-5">{section.items.map((text) => <li key={text}>{text}</li>)}</ul>}
          </section>
        ))}
      </div>
    </Card>
  );
}

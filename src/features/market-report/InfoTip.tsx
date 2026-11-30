import { CircleAlert } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";

interface InfoTipProps {
  /** What the explanation is about; read as "<label> 설명". */
  label: string;
  children: ReactNode;
}

/**
 * The "!" button next to a section title. The explanation stays in the page (hidden until
 * opened) so the prerendered HTML keeps it; Escape or a click outside closes it.
 */
export default function InfoTip({ label, children }: InfoTipProps) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const root = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("mousedown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  return (
    <span className="info-tip" ref={root}>
      <button
        type="button"
        className="info-tip__button"
        aria-label={`${label} 설명`}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
      >
        <CircleAlert size={15} aria-hidden />
      </button>
      <span id={panelId} role="note" className="info-tip__panel" hidden={!open}>{children}</span>
    </span>
  );
}

interface TitleWithInfoProps {
  title: ReactNode;
  label: string;
  info: ReactNode;
  level?: 2 | 3;
  id?: string;
}

/** A section title with its "!" explanation beside it. */
export function TitleWithInfo({ title, label, info, level = 2, id }: TitleWithInfoProps) {
  const Heading = level === 2 ? "h2" : "h3";
  return (
    <div className="report-title-row">
      <Heading id={id}>{title}</Heading>
      <InfoTip label={label}>{info}</InfoTip>
    </div>
  );
}

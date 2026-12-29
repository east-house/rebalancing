import { useRef, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";

import { cn } from "../lib/utils";
import { Button } from "./ui/button";

const RECENT = 5;

interface RecentRowsProps<T> {
  /** Oldest first, as the accounts store them. */
  items: T[];
  /** What one item is called, for the button: "체결", "배당". */
  noun: string;
  children: (rows: T[]) => ReactNode;
}

/** A long record, newest first: the last few rows, and a button that opens all of them. */
export default function RecentRows<T>({ items, noun, children }: RecentRowsProps<T>) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const newest = [...items].reverse();
  const toggle = () => {
    setOpen(!open);
    // Closing removes the rows above the button; keep it on screen instead of jumping to later content.
    if (open) requestAnimationFrame(() => button.current?.scrollIntoView?.({ block: "center" }));
  };
  return (
    <>
      {children(open ? newest : newest.slice(0, RECENT))}
      {items.length > RECENT && (
        <Button ref={button} variant="outline" size="lg" onClick={toggle} className="mt-4 w-full sm:w-auto sm:self-start">
          {open ? `최근 ${RECENT}건만 보기` : `${noun} ${items.length}건 모두 보기`}
          <ChevronDown aria-hidden className={cn("transition-transform", open && "rotate-180")} />
        </Button>
      )}
    </>
  );
}

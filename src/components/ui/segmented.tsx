import type { ReactNode } from "react";

import { cn } from "../../lib/utils";

interface Item<T extends string> { value: T; label: ReactNode }
interface Props<T extends string> {
  items: Item<T>[];
  value: T;
  onChange: (value: T) => void;
  label: string;
  /** "tabs" switches panels (role=tablist); "toggle" picks a mode with pressed buttons. */
  mode?: "tabs" | "toggle";
  className?: string;
}

/** One selector style for every in-page switch (strategy, start mode). */
export function Segmented<T extends string>({ items, value, onChange, label, mode = "toggle", className }: Props<T>) {
  return <div role={mode === "tabs" ? "tablist" : "group"} aria-label={label}
    className={cn("inline-flex max-w-full gap-1 overflow-x-auto rounded-md bg-muted p-1", className)}>
    {items.map(item => {
      const active = item.value === value;
      return <button key={item.value} type="button" onClick={() => onChange(item.value)}
        {...(mode === "tabs" ? { role: "tab", "aria-selected": active } : { "aria-pressed": active })}
        className={cn("h-8 shrink-0 rounded-[5px] px-3 text-sm font-semibold whitespace-nowrap text-subtle-foreground transition-colors hover:text-foreground",
          active && "bg-card text-primary shadow-[0_1px_2px_rgb(16_24_40/8%)]", active && "is-active")}>{item.label}</button>;
    })}
  </div>;
}

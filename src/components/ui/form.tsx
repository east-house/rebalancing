import { forwardRef, type InputHTMLAttributes, type LabelHTMLAttributes, type SelectHTMLAttributes } from "react";
import { ChevronDown } from "lucide-react";

import { cn } from "../../lib/utils";

const control = "h-11 w-full min-w-0 rounded-md border border-input bg-card px-3 text-base text-foreground transition-colors hover:border-subtle-foreground/40 focus-visible:border-primary disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...props }, ref) =>
  <input ref={ref} className={cn(control, "tabular-nums", className)} {...props} />);
Input.displayName = "Input";

/** shadcn "native select": keeps the platform listbox, keyboard and form behaviour. */
export const NativeSelect = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(({ className, children, ...props }, ref) =>
  <div className={cn("relative min-w-0", className)}>
    <select ref={ref} className={cn(control, "appearance-none pr-8")} {...props}>{children}</select>
    <ChevronDown aria-hidden className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
  </div>);
NativeSelect.displayName = "NativeSelect";

/** Label that wraps its control: text on top, 6px gap. */
export function Field({ className, children, ...props }: LabelHTMLAttributes<HTMLLabelElement>) {
  return <label className={cn("flex min-w-0 flex-col gap-1.5 text-xs font-semibold text-subtle-foreground", className)} {...props}>{children}</label>;
}

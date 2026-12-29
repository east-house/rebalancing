import type { HTMLAttributes } from "react";

import { cn } from "../../lib/utils";

/**
 * One section of a page. `sheet` (default) is something to read: no box, a rule on top. `panel` is
 * something to operate, such as a calculator: a tinted block. Spacing comes from the parent's gap.
 */
export function Card({ className, variant = "sheet", ...props }: HTMLAttributes<HTMLElement> & { variant?: "sheet" | "panel" }) {
  return <section className={cn(variant, className)} {...props} />;
}

export function CardHeader({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("mb-4 flex flex-col gap-1", className)} {...props} />;
}

export function CardTitle({ className, ...props }: HTMLAttributes<HTMLHeadingElement>) {
  return <h2 className={cn("m-0 text-lg font-bold tracking-tight", className)} {...props} />;
}

export function CardDescription({ className, ...props }: HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn("m-0 text-sm text-muted-foreground", className)} {...props} />;
}

/** Native <details> styled as a quiet disclosure row. */
export const disclosureClass = "group border-t py-3 text-sm [&_summary]:cursor-pointer [&_summary]:font-semibold [&_summary]:text-foreground [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5 [&_li]:my-1 [&_p]:my-2 text-subtle-foreground";

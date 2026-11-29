import type { HTMLAttributes } from "react";

import { cn } from "../../lib/utils";

/** Surface block. Spacing between cards comes from the parent's gap, never from card margins. */
export function Card({ className, ...props }: HTMLAttributes<HTMLElement>) {
  return <section className={cn("min-w-0 rounded-lg border bg-card p-4 text-card-foreground md:p-5", className)} {...props} />;
}

export function CardHeader({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("mb-3 flex flex-col gap-1", className)} {...props} />;
}

export function CardTitle({ className, ...props }: HTMLAttributes<HTMLHeadingElement>) {
  return <h2 className={cn("m-0 text-md font-bold tracking-tight", className)} {...props} />;
}

export function CardDescription({ className, ...props }: HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn("m-0 text-sm text-muted-foreground", className)} {...props} />;
}

/** Native <details> styled as a quiet disclosure row. */
export const disclosureClass = "group rounded-md border bg-card px-3 py-2 text-sm [&_summary]:cursor-pointer [&_summary]:font-semibold [&_summary]:text-foreground [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5 [&_li]:my-1 [&_p]:my-2 text-subtle-foreground";

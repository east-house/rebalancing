import type { HTMLAttributes } from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "../../lib/utils";

const alertVariants = cva("flex items-start gap-2 rounded-md border px-3 py-2.5 text-sm [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0", {
  variants: {
    variant: {
      info: "border-border bg-card text-subtle-foreground",
      primary: "border-primary/20 bg-primary-soft text-primary-hover",
      success: "border-success/20 bg-success-soft text-success",
      warning: "border-warn/20 bg-warn-soft text-warn",
      destructive: "border-destructive/20 bg-destructive-soft text-destructive",
    },
  },
  defaultVariants: { variant: "info" },
});

export function Alert({ className, variant, ...props }: HTMLAttributes<HTMLParagraphElement> & VariantProps<typeof alertVariants>) {
  return <p className={cn(alertVariants({ variant }), "m-0", className)} {...props} />;
}

const badgeVariants = cva("inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold", {
  variants: {
    variant: {
      default: "bg-muted text-subtle-foreground",
      primary: "bg-primary-soft text-primary",
      buy: "bg-buy-soft text-buy",
      sell: "bg-sell-soft text-sell",
      warning: "bg-warn-soft text-warn",
    },
  },
  defaultVariants: { variant: "default" },
});

export function Badge({ className, variant, ...props }: HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export function Progress({ value, max, label, className }: { value: number; max: number; label: string; className?: string }) {
  return <div className={cn("h-1.5 w-full overflow-hidden rounded-full bg-muted", className)} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}>
    <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${max ? (value / max) * 100 : 0}%` }} />
  </div>;
}

import { Slot } from "@radix-ui/react-slot";
import { type VariantProps, cva } from "class-variance-authority";
import type * as React from "react";

import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded px-2 whitespace-nowrap transition-[color,box-shadow] focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&>svg]:pointer-events-none [&>svg]:size-3",
  {
    variants: {
      variant: {
        default: "font-normal",
        bold: "font-bold uppercase",
      },
      size: {
        sm: "h-4 text-sm",
        md: "h-5 text-md",
        lg: "h-6 text-md",
      },
      colorScheme: {
        neutral: "bg-neutral-bg text-neutral-fg",
        primary: "bg-primary-bg text-primary-fg",
        danger: "bg-danger-bg text-danger-fg",
        success: "bg-success-bg text-success-fg",
        warning: "bg-warning-bg text-warning-fg",
        yellow: "bg-yellow-100 text-yellow-800 dark:bg-yellow-800 dark:text-yellow-200",
        teal: "bg-teal-100 text-teal-800 dark:bg-teal-800 dark:text-teal-200",
        cyan: "bg-cyan-100 text-cyan-800 dark:bg-cyan-800 dark:text-cyan-200",
        blue: "bg-blue-100 text-blue-800 dark:bg-blue-800 dark:text-blue-200",
        pink: "bg-pink-100 text-pink-800 dark:bg-pink-800 dark:text-pink-200",
      },
    },
    defaultVariants: {
      colorScheme: "neutral",
      size: "md",
      variant: "default",
    },
  },
);

function Badge({
  className,
  variant,
  colorScheme,
  size = "md",
  asChild = false,
  ...props
}: React.ComponentProps<"span"> & VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : "span";

  return (
    <Comp
      data-slot="badge"
      className={cn(badgeVariants({ variant, colorScheme, size }), className)}
      {...props}
    />
  );
}

export { Badge, badgeVariants };

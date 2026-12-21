"use client";

import * as React from "react";
import * as CheckboxPrimitive from "@radix-ui/react-checkbox";
import { cva, type VariantProps } from "class-variance-authority";

/** Weight of a base-size icon: a stroke of 2 on a 24px grid, drawn at 14px. */
const TICK_STROKE_WIDTH = (2 * 14) / 24;

const checkboxVariants = cva(
  "group/checkbox border-control-border ring-offset-background focus-visible:ring-ring enabled:hover:border-control-fill data-[state=checked]:bg-control-fill data-[state=checked]:border-control-fill data-[state=checked]:text-primary-foreground data-[state=indeterminate]:bg-control-fill data-[state=indeterminate]:border-control-fill data-[state=indeterminate]:text-primary-foreground peer shrink-0 rounded-sm border focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden disabled:cursor-not-allowed disabled:opacity-50",
  {
    variants: {
      size: {
        default: "h-4 w-4",
        sm: "h-3.5 w-3.5",
      },
      variant: {
        default: "",
        muted: "opacity-60",
      },
    },
    defaultVariants: {
      size: "default",
      variant: "default",
    },
  },
);

type CheckboxProps = Pick<
  Omit<
    React.ComponentPropsWithoutRef<typeof CheckboxPrimitive.Root>,
    "className"
  >,
  | "aria-hidden"
  | "aria-label"
  | "checked"
  | "disabled"
  | "id"
  | "onCheckedChange"
  | "onClick"
  | "tabIndex"
> &
  VariantProps<typeof checkboxVariants>;

const Checkbox = React.forwardRef<
  React.ComponentRef<typeof CheckboxPrimitive.Root>,
  CheckboxProps
>(({ size, variant, ...props }, ref) => (
  <CheckboxPrimitive.Root
    ref={ref}
    className={checkboxVariants({ size, variant })}
    {...props}
  >
    <CheckboxPrimitive.Indicator className="block size-full text-current">
      {/* Drawn on the 14px content box inside the border; the stroke keeps its width at every size. */}
      <svg
        viewBox="0 0 14 14"
        fill="none"
        stroke="currentColor"
        strokeWidth={TICK_STROKE_WIDTH}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="size-full"
      >
        <path
          d="M3.5 7.25 6 9.75l4.5-5.5"
          vectorEffect="non-scaling-stroke"
          className="group-data-[state=indeterminate]/checkbox:hidden"
        />
        <path
          d="M4 7h6"
          vectorEffect="non-scaling-stroke"
          className="hidden group-data-[state=indeterminate]/checkbox:block"
        />
      </svg>
    </CheckboxPrimitive.Indicator>
  </CheckboxPrimitive.Root>
));
Checkbox.displayName = CheckboxPrimitive.Root.displayName;

export { Checkbox };

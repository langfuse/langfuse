import type * as React from "react";
import { DropdownIndicator } from "@/src/components/design-system/DropdownIndicator/DropdownIndicator";
import { Button } from "@/src/components/ui/button";

/** CompactPickerButton is the outlined picker trigger of compact filter rows, for use as a popover or select trigger. */
export const CompactPickerButton = ({
  title,
  children,
  "aria-controls": ariaControls,
  "aria-expanded": ariaExpanded = false,
  ...props
}: Omit<
  React.ComponentProps<typeof Button>,
  "variant" | "className" | "children"
> & {
  title?: string;
  children: React.ReactNode;
}) => (
  <Button
    variant="outline"
    role="combobox"
    type="button"
    className="flex w-full min-w-0 items-center justify-between gap-2"
    aria-controls={ariaControls}
    aria-expanded={ariaExpanded}
    {...props}
  >
    <span className="min-w-0 truncate" title={title}>
      {children}
    </span>
    <DropdownIndicator />
  </Button>
);

import { ChevronRight } from "@langfuse/icons";
import { type ReactNode } from "react";

import { cn } from "@/src/utils/tailwind";

import styles from "./TemplatePreview.module.css";

const HUE_CLASS = {
  blue: styles.blue,
  violet: styles.violet,
  orange: styles.orange,
  neutral: styles.neutral,
  none: undefined,
};

/** Sized like a `md` badge. */
const CHIP_CLASS =
  "bg-background flex h-4.75 items-center gap-1 rounded-sm px-1.75 text-xs leading-none";

type TemplatePreviewRootProps = {
  hue: keyof typeof HUE_CLASS;
  /** Shown over the tile while the parent card (`group/card`) is hovered. */
  hoverLabel: string;
  children: ReactNode;
};

/** Preview tile of a template card: sample chips or a logo on a grey well with a mesh in `hue`. */
function TemplatePreviewRoot({
  hue,
  hoverLabel,
  children,
}: TemplatePreviewRootProps) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        styles.preview,
        HUE_CLASS[hue],
        "flex h-20 items-center justify-center overflow-hidden rounded-md px-3",
      )}
    >
      <div className="flex max-w-full min-w-0 items-center justify-center gap-1">
        {children}
      </div>
      <div className="absolute inset-0 hidden items-center justify-center bg-black/40 text-white backdrop-blur-xs group-hover/card:flex">
        <span className="flex items-center gap-1 text-sm font-bold">
          {hoverLabel}
          {/* Same optical nudge as DropdownIndicator for icons beside text. */}
          <ChevronRight size="base" __rawClassName="translate-y-px" />
        </span>
      </div>
    </div>
  );
}

type TemplatePreviewChipProps = {
  label: string;
  value: string;
};

/** Sample `label: value` in the page colour. */
function TemplatePreviewChip({ label, value }: TemplatePreviewChipProps) {
  return (
    <span className={cn(CHIP_CLASS, "min-w-0")}>
      <span className="text-muted-foreground flex min-w-0 font-mono">
        <span className="truncate py-0.5" title={label}>
          {label}
        </span>
        <span className="py-0.5">:</span>
      </span>
      <span className="text-foreground truncate py-0.5 font-mono" title={value}>
        {value}
      </span>
    </span>
  );
}

type TemplatePreviewOverflowCountProps = {
  count: number;
};

/** `+N` chip for the samples that are not shown. */
function TemplatePreviewOverflowCount({
  count,
}: TemplatePreviewOverflowCountProps) {
  return (
    <span className={cn(CHIP_CLASS, "shrink-0")}>
      <span className="text-muted-foreground py-0.5 font-mono">+{count}</span>
    </span>
  );
}

const TemplatePreview = Object.assign(TemplatePreviewRoot, {
  Chip: TemplatePreviewChip,
  OverflowCount: TemplatePreviewOverflowCount,
});

export { TemplatePreview };

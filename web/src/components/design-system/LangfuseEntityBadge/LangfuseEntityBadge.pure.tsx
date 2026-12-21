import { cva } from "class-variance-authority";
import {
  LangfuseEntityTypeIcon,
  type LangfuseItemType,
} from "../LangfuseEntityTypeIcon/LangfuseEntityTypeIcon.pure";
import { getLangfuseEntityTypeLabels } from "@/src/fns/getLangfuseEntityTypeLabels.pure";

const langfuseEntityBadgeVariants = cva(
  "flex items-center gap-1 overflow-hidden rounded-sm border text-xs leading-none font-normal whitespace-nowrap text-foreground-secondary transition-colors focus:outline-hidden focus:ring-2 focus:ring-ring focus:ring-offset-2",
  {
    variants: {
      showLabel: {
        true: "max-w-fit border-border px-1",
        false: "max-w-none justify-center border-transparent p-0",
      },
      isSmall: { true: "", false: "" },
    },
    compoundVariants: [
      { showLabel: true, isSmall: true, class: "h-4" },
      { showLabel: true, isSmall: false, class: "h-5.25" },
      { showLabel: false, isSmall: true, class: "size-4" },
      { showLabel: false, isSmall: false, class: "size-6" },
    ],
  },
);

export function LangfuseEntityBadge({
  type,
  showLabel = false,
  isSmall = false,
}: {
  type: LangfuseItemType;
  showLabel?: boolean;
  isSmall?: boolean;
}) {
  const { label, displayLabel } = getLangfuseEntityTypeLabels(type);

  return (
    <div
      title={label}
      className={langfuseEntityBadgeVariants({ showLabel, isSmall })}
    >
      {!showLabel && (
        <LangfuseEntityTypeIcon type={type} size={isSmall ? "sm" : "base"} />
      )}
      {showLabel && (
        <span className="truncate" title={displayLabel}>
          {displayLabel}
        </span>
      )}
    </div>
  );
}

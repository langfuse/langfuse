import { type IconComponent, X } from "@langfuse/icons";
import { cva, type VariantProps } from "class-variance-authority";

import { TagShell, type TagShellProps } from "../TagShell/TagShell";

export const markerColors = {
  foreground: "bg-foreground",
  pink: "bg-pink-500/80 dark:bg-pink-400/80",
  amber: "bg-amber-500/80 dark:bg-amber-400/80",
  orange: "bg-orange-500/80 dark:bg-orange-400/80",
  emerald: "bg-emerald-500/80 dark:bg-emerald-400/80",
  yellow: "bg-yellow-500/80 dark:bg-yellow-400/80",
  green: "bg-green-500/80 dark:bg-green-400/80",
  blue: "bg-blue-500/80 dark:bg-blue-400/80",
  purple: "bg-purple-500/80 dark:bg-purple-400/80",
  violet: "bg-violet-500/80 dark:bg-violet-400/80",
  teal: "bg-teal-500/80 dark:bg-teal-400/80",
} as const;

const markerVariants = cva("size-2 shrink-0 rounded-full", {
  variants: { color: markerColors },
});

type TagProps = {
  text: string;
  /** Muted text after the value, e.g. `(current)`. */
  secondaryText?: string;
  /** Color of the leading dot. */
  color?: NonNullable<VariantProps<typeof markerVariants>["color"]>;
  /** Shown before the text. */
  icon?: IconComponent;
  /** Warning and error tint the chip; default keeps the filled look. */
  status?: TagShellProps["status"];
  /** Shows a remove button after the text. */
  remove?: { onRemove: () => void; disabled?: boolean };
};

/** A selected value or label: filled, mono, with an optional remove button. */
export function Tag({
  text,
  secondaryText,
  color,
  icon: Icon,
  status,
  remove,
}: TagProps) {
  const handleRemoveClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    remove?.onRemove();
  };

  return (
    <TagShell status={status}>
      {color && <span aria-hidden className={markerVariants({ color })} />}
      {Icon && <Icon size="sm" color="tertiary" aria-hidden />}
      <span
        className="min-w-0 truncate py-0.5"
        title={[text, secondaryText].filter(Boolean).join(" ")}
      >
        {text}
        {secondaryText && (
          <span className="text-foreground-tertiary ml-1">{secondaryText}</span>
        )}
      </span>
      {remove && (
        <button
          type="button"
          disabled={remove.disabled}
          aria-label={`Remove ${text}`}
          className="text-foreground-tertiary hover:text-foreground -mr-0.5 flex shrink-0 items-center rounded-sm disabled:cursor-not-allowed"
          onClick={handleRemoveClick}
        >
          <X size="sm" />
        </button>
      )}
    </TagShell>
  );
}

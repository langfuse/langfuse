import { type IconComponent } from "@langfuse/icons";
import { DropdownIndicator } from "@/src/components/design-system/DropdownIndicator/DropdownIndicator";
import { cn } from "@/src/utils/tailwind";

/** A row-shaped card: icon tile, title, chevron. With `disclosure` it opens or closes the list it names. */
export function ListCard({
  icon: Icon,
  title,
  detail,
  disclosure,
  disabled,
  onClick,
}: {
  icon: IconComponent;
  title: string;
  /** A muted line under the title. */
  detail?: string;
  disclosure?: { expanded: boolean; controls: string };
  disabled?: boolean;
  onClick: () => void;
}) {
  const expanded = disclosure?.expanded ?? false;
  return (
    <button
      type="button"
      aria-expanded={disclosure?.expanded}
      aria-controls={expanded ? disclosure?.controls : undefined}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "focus-visible:border-foreground/40 focus-visible:ring-foreground/10 flex min-w-0 flex-1 items-center gap-3 rounded-lg border p-2 text-left transition-colors focus-visible:ring-3 focus-visible:outline-hidden disabled:cursor-not-allowed disabled:opacity-50",
        expanded
          ? "bg-background"
          : "bg-muted enabled:hover:bg-border border-transparent",
      )}
    >
      <span
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-md",
          expanded ? "bg-muted" : "bg-background",
        )}
      >
        <Icon size="base" color="default" aria-hidden />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span>{title}</span>
        {detail !== undefined && (
          <span className="text-muted-foreground text-xs">{detail}</span>
        )}
      </span>
      <DropdownIndicator direction={expanded ? "down" : "right"} />
    </button>
  );
}

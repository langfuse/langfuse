import { type IconComponent } from "@langfuse/icons";
import { cva } from "class-variance-authority";
import { DropdownIndicator } from "@/src/components/design-system/DropdownIndicator/DropdownIndicator";
import { cn } from "@/src/utils/tailwind";
import { WidgetTypeIllustration } from "./WidgetTypeIllustration";

const listCardVariants = cva(
  "focus-visible:border-foreground/40 focus-visible:ring-foreground/10 flex min-w-0 items-center gap-3 rounded-lg border p-2 text-left transition-colors focus-visible:ring-3 focus-visible:outline-hidden disabled:opacity-50",
  {
    variants: {
      variant: {
        filled:
          "bg-muted enabled:hover:bg-border flex-1 border-transparent disabled:cursor-not-allowed",
        open: "bg-background flex-1 disabled:cursor-not-allowed",
        outline: "group hover:bg-accent disabled:pointer-events-none",
      },
    },
  },
);

type ListCardProps = {
  title: string;
  disabled?: boolean;
  onClick: () => void;
} & (
  | {
      icon: IconComponent;
      /** A muted line under the title. */
      detail?: string;
      disclosure?: { expanded: boolean; controls: string };
      thumbnail?: undefined;
    }
  | {
      /** Chart types sketched in a tile before the title. The card is outlined, has no chevron and truncates its title. */
      thumbnail: string[];
    }
);

function ThumbnailContent({
  thumbnail,
  title,
}: {
  thumbnail: string[];
  title: string;
}) {
  return (
    <>
      <span className="bg-muted group-hover:bg-background flex h-14 w-20 shrink-0 items-center justify-center rounded-md transition-colors">
        <span className="grid grid-cols-2 gap-1">
          {thumbnail.map((type) => (
            <WidgetTypeIllustration key={type} type={type} size="sm" />
          ))}
        </span>
      </span>
      <span className="min-w-0 truncate" title={title}>
        {title}
      </span>
    </>
  );
}

function IconContent({
  icon: Icon,
  title,
  detail,
  expanded,
}: {
  icon: IconComponent;
  title: string;
  detail?: string;
  expanded: boolean;
}) {
  return (
    <>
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
    </>
  );
}

/** A row-shaped card: icon tile, title, chevron. With `disclosure` it opens or closes the list it names. With `thumbnail` it shows a chart sketch and a title. */
export function ListCard(props: ListCardProps) {
  const { title, disabled, onClick } = props;
  const disclosure = props.thumbnail ? undefined : props.disclosure;
  const expanded = disclosure?.expanded ?? false;
  const iconVariant = expanded ? "open" : "filled";
  return (
    <button
      type="button"
      aria-expanded={disclosure?.expanded}
      aria-controls={expanded ? disclosure?.controls : undefined}
      disabled={disabled}
      onClick={onClick}
      className={listCardVariants({
        variant: props.thumbnail ? "outline" : iconVariant,
      })}
    >
      {props.thumbnail ? (
        <ThumbnailContent thumbnail={props.thumbnail} title={title} />
      ) : (
        <IconContent
          icon={props.icon}
          title={title}
          detail={props.detail}
          expanded={expanded}
        />
      )}
    </button>
  );
}

import { type ObservationLevelType } from "@langfuse/shared";
import { type ReactNode } from "react";

import { ItemTypeTile } from "@/src/components/ItemBadge";
import { type LangfuseItemType } from "@/src/components/design-system/LangfuseEntityTypeIcon/LangfuseEntityTypeIcon.pure";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { TitleRenameField } from "@/src/components/TitleRenameField";
import DocPopup, {
  DocPopupTrigger,
  type DocPopupProps,
} from "@/src/components/layouts/doc-popup";
import { ObservationLevelBadge } from "@/src/features/traces/components/ObservationLevelBadge";
import { cn } from "@/src/utils/tailwind";

type EntityTitleProps = {
  /** Type tile before the title; pages without an entity type omit it. */
  type?: LangfuseItemType;
  /** Plain title; also the native tooltip. */
  title: string;
  /** Makes the title a field that renames in place; `title` is the saved name. */
  rename?: {
    /** Accessible name of the field. */
    label: string;
    onRename: (name: string) => void;
  };
  /** Explains the title on hover, e.g. why it cannot be renamed. */
  tooltip?: string;
  /** Doc popup right after the title text. */
  help?: DocPopupProps;
  /** Observation level badge after the title; DEFAULT shows nothing. */
  level?: ObservationLevelType;
  /** Badges after the title, on the title's text baseline. */
  badges?: ReactNode;
  /** `sm`: for a title inside a panel that has its own heading. */
  size?: "default" | "sm";
  as: "h2" | "span";
  isFocusable?: boolean;
  "data-testid"?: string;
};

/** Tile + title row shared by the page, peek, trace and observation headers. */
export function EntityTitle({
  type,
  title,
  rename,
  tooltip,
  help,
  level,
  badges,
  size = "default",
  as: Heading,
  isFocusable,
  "data-testid": testId,
}: EntityTitleProps) {
  const titleText = tooltip ? (
    <Tooltip label={tooltip} placement="bottom">
      {({ getTriggerProps }) => (
        <span className="cursor-help" {...getTriggerProps()}>
          {title}
        </span>
      )}
    </Tooltip>
  ) : (
    title
  );
  return (
    <div className="flex min-w-0 items-center gap-2">
      {type && <ItemTypeTile type={type} />}
      <Heading
        className={cn(
          // Explicit colour: titles are the emphasis tier and never inherit a container tint.
          "ph-no-capture text-primary min-w-0 pt-px pb-0.75 font-bold",
          rename ? "flex items-center" : "truncate",
          // A leading class must follow the font size, or tailwind-merge drops it.
          size === "sm" ? "text-base" : "text-lg leading-6",
          isFocusable && "focus:outline-hidden",
          badges && "self-baseline",
        )}
        title={tooltip || rename ? undefined : title}
        tabIndex={isFocusable ? 0 : undefined}
        data-testid={testId}
      >
        {rename ? (
          <TitleRenameField
            key={title}
            name={title}
            label={rename.label}
            onRename={rename.onRename}
          />
        ) : (
          titleText
        )}
        {help && (
          <span className="whitespace-nowrap">
            &nbsp;
            <DocPopup
              description={help.description}
              href={help.href}
              className={help.className}
            >
              {({ getTriggerProps }) => (
                <DocPopupTrigger triggerProps={getTriggerProps()} />
              )}
            </DocPopup>
          </span>
        )}
      </Heading>
      {level && level !== "DEFAULT" && <ObservationLevelBadge level={level} />}
      {badges && <div className="flex shrink-0 self-baseline">{badges}</div>}
    </div>
  );
}

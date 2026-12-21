import { cva, type VariantProps } from "class-variance-authority";
import { clsx } from "clsx";
import { InfoIcon, type IconComponent } from "@langfuse/icons";
import { type CellContext, type RowData } from "@tanstack/react-table";
import { type ReactNode } from "react";

import { Badge } from "@/src/components/design-system/Badge/Badge.pure";
import { CopyIconButton } from "@/src/components/design-system/CopyIconButton/CopyIconButton.pure";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton.pure";
import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText.pure";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip.pure";
import {
  createTableColumn,
  type TableColumnOptions,
} from "./utils/createTableColumn.pure";

const textVariants = cva("min-w-0 truncate", {
  variants: {
    variant: {
      default: "",
      code: "font-mono",
    },
  },
  defaultVariants: {
    variant: "default",
  },
});

type TextVariant = NonNullable<VariantProps<typeof textVariants>["variant"]>;

type TextValueMapper<TData extends RowData, TValue> = (
  value: TValue | null | undefined,
  context: CellContext<TData, TValue | null | undefined>,
) => string | { type: "loading" } | undefined;

type TextTableColumnOptions<TData extends RowData, TValue> = TableColumnOptions<
  TData,
  TValue
> &
  ([TValue] extends [string]
    ? { mapValue?: TextValueMapper<TData, TValue> }
    : { mapValue: TextValueMapper<TData, TValue> });

type TextTableColumnTrailingAction<TData extends RowData, TValue> =
  | {
      type: "copy-to-clipboard";
      /** Tooltip text shown before copying. Defaults to `"Copy to clipboard"`. */
      tooltipLabel?: string;
      /** Derives the clipboard value when it differs from the displayed text. */
      getCopyValue?: (
        value: string,
        context: CellContext<TData, TValue | null | undefined>,
      ) => string;
      /** Called after the value was written to the clipboard. */
      onAfterCopy?: (
        context: CellContext<TData, TValue | null | undefined>,
      ) => void;
    }
  | {
      type: "custom";
      icon: IconComponent;
      label: string;
      onClick: (context: CellContext<TData, TValue | null | undefined>) => void;
      /** Hides the action on rows it does not apply to. */
      hidden?: (
        context: CellContext<TData, TValue | null | undefined>,
      ) => boolean;
    };

export function createTextTableColumn<TData extends RowData, TValue = string>({
  mapValue,
  nullValue,
  variant = "default",
  trailingAction: columnTrailingAction,
  tooltip,
  status,
  ...options
}: TextTableColumnOptions<TData, TValue> & {
  nullValue?: string;
  variant?: TextVariant;
  /**
   * Marks a row whose value no longer applies, e.g. one superseded by another
   * row: the text is muted and followed by the returned label.
   */
  status?: (
    context: CellContext<TData, TValue | null | undefined>,
  ) => { label: string; description: string } | undefined;
} & (
    | {
        trailingAction?: TextTableColumnTrailingAction<TData, TValue>;
        tooltip?: never;
      }
    | {
        tooltip: (
          context: CellContext<TData, TValue | null | undefined>,
        ) => string | undefined;
        trailingAction?: never;
      }
  )) {
  const loadingCell = <SkeletonText length={16} />;

  return createTableColumn<TData, TValue>({
    ...options,
    loadingCell,
    renderCell: (value, context) => {
      const text = mapValue ? mapValue(value, context) : value;
      const trailingAction = rowTrailingAction(columnTrailingAction, context);

      if (text === null || text === undefined) {
        if (!trailingAction)
          return nullValue ? <Text value={nullValue} /> : null;
        if (trailingAction.type === "copy-to-clipboard") {
          return nullValue ? (
            <CopyableText
              value={nullValue}
              copyValue={
                trailingAction.getCopyValue
                  ? trailingAction.getCopyValue(nullValue, context)
                  : nullValue
              }
              tooltipLabel={trailingAction.tooltipLabel}
              onAfterCopy={() => trailingAction.onAfterCopy?.(context)}
            />
          ) : null;
        }

        return (
          <TextWithTrailingAction
            value={nullValue}
            action={trailingAction}
            context={context}
          />
        );
      }
      if (typeof text !== "string") return loadingCell;

      const rowStatus = status?.(context);
      if (rowStatus) {
        return (
          <TextWithStatus value={text} status={rowStatus} variant={variant} />
        );
      }

      if (tooltip) {
        const content = tooltip(context);
        if (content) {
          return (
            <TextWithAction
              value={text}
              variant={variant}
              action={
                <Tooltip label={content}>
                  {({ getTriggerProps }) => (
                    <button
                      type="button"
                      {...getTriggerProps()}
                      aria-label="More information"
                      className="flex items-center"
                    >
                      <InfoIcon size="sm" color="muted" />
                    </button>
                  )}
                </Tooltip>
              }
            />
          );
        }
      }

      if (trailingAction?.type === "copy-to-clipboard") {
        const copyValue = trailingAction.getCopyValue
          ? trailingAction.getCopyValue(text, context)
          : text;
        return (
          <CopyableText
            value={text}
            copyValue={copyValue}
            variant={variant}
            tooltipLabel={trailingAction.tooltipLabel}
            onAfterCopy={() => trailingAction.onAfterCopy?.(context)}
          />
        );
      }
      if (trailingAction?.type === "custom") {
        return (
          <TextWithTrailingAction
            value={text}
            variant={variant}
            action={trailingAction}
            context={context}
          />
        );
      }

      return <Text value={text} variant={variant} />;
    },
  });
}

/** rowTrailingAction is the column's trailing action unless it is hidden on the row */
function rowTrailingAction<TData extends RowData, TValue>(
  action: TextTableColumnTrailingAction<TData, TValue> | undefined,
  context: CellContext<TData, TValue | null | undefined>,
): TextTableColumnTrailingAction<TData, TValue> | undefined {
  if (action?.type === "custom" && action.hidden?.(context)) return undefined;
  return action;
}

function TextWithTrailingAction<TData extends RowData, TValue>({
  action,
  context,
  value,
  variant,
}: {
  action: Extract<
    TextTableColumnTrailingAction<TData, TValue>,
    { type: "custom" }
  >;
  context: CellContext<TData, TValue | null | undefined>;
  value?: string;
  variant?: TextVariant;
}) {
  return (
    <TextWithAction
      value={value}
      variant={variant}
      action={
        <span className="opacity-0 transition-opacity group-hover/row:opacity-100 focus-within:opacity-100">
          <IconButton
            icon={action.icon}
            label={action.label}
            size="xs"
            onClick={() => action.onClick(context)}
          />
        </span>
      }
    />
  );
}

function TextWithAction({
  action,
  value,
  variant,
}: {
  // TODO: typed API
  // eslint-disable-next-line @repo/no-node-slot-props -- text cells still append a copy button or an info tooltip
  action: ReactNode;
  value?: string;
  variant?: TextVariant;
}) {
  return (
    <div className="flex w-full min-w-0 items-center gap-1">
      {value ? (
        <span className={textVariants({ variant })} title={value}>
          {value}
        </span>
      ) : null}
      <span className="inline-flex shrink-0 p-1">{action}</span>
    </div>
  );
}

function TextWithStatus({
  value,
  status,
  variant,
}: {
  value: string;
  status: { label: string; description: string };
  variant?: TextVariant;
}) {
  return (
    <div className="flex w-full min-w-0 items-center gap-2">
      <span
        className={clsx("text-muted-foreground", textVariants({ variant }))}
        title={value}
      >
        {value}
      </span>
      <Badge
        size="sm"
        color="filled"
        text={status.label}
        title={status.description}
      />
    </div>
  );
}

function Text({ value, variant }: { value: string; variant?: TextVariant }) {
  return (
    <span
      className={clsx("block w-full", textVariants({ variant }))}
      title={value}
    >
      {value}
    </span>
  );
}

function CopyableText({
  value,
  copyValue,
  variant,
  tooltipLabel = "Copy to clipboard",
  onAfterCopy,
}: {
  value: string;
  copyValue: string;
  variant?: TextVariant;
  tooltipLabel?: string;
  onAfterCopy: () => void;
}) {
  return (
    <TextWithAction
      value={value}
      variant={variant}
      action={
        <CopyIconButton
          value={copyValue}
          tooltipLabel={tooltipLabel}
          onAfterCopy={onAfterCopy}
        />
      }
    />
  );
}

import { X, type IconComponent } from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button.pure";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton.pure";
import { Spinner } from "@/src/components/design-system/Spinner/Spinner.pure";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip.pure";
import { formatNumber } from "@/src/fns/formatting/formatNumber.pure";

export type SelectionBarAction = {
  id: string;
  label: string;
  icon: IconComponent | null;
  isDisabled: boolean;
  disabledReason: string | null;
  onClick: () => void;
  /** Destructive actions render last, with a red border. */
  tone?: "neutral" | "destructive";
};

type ExactOrMatching =
  | { status: "exact"; count: number }
  | { status: "matching" };

export type SelectionBarProps = {
  onClear: () => void;
  actions: SelectionBarAction[];
  /** The page that owns the bar is hidden, so the bar hides with it. */
  isHidden: boolean;
  selection:
    | { status: "partial"; selectedCount: number }
    | {
        status: "page";
        selectedCount: number;
        total: ExactOrMatching;
        onSelectAll: () => void;
      }
    | {
        status: "all";
        total: ExactOrMatching | { status: "loading" };
      };
};

const destructiveButtonClassName =
  "border-destructive text-destructive inline-flex h-7 items-center justify-center gap-1.5 rounded-sm border bg-background px-2 text-xs leading-none whitespace-nowrap hover:bg-destructive/10 disabled:cursor-not-allowed disabled:opacity-50";

function formatCount(count: number) {
  return formatNumber(count, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
}

function selectionLabel(selection: SelectionBarProps["selection"]) {
  if (selection.status === "all") {
    if (selection.total.status === "loading") return null;
    if (selection.total.status === "matching") return "All matching selected";
    return `All ${formatCount(selection.total.count)} selected`;
  }
  return `${formatCount(selection.selectedCount)} selected`;
}

function selectAllLabel(total: ExactOrMatching) {
  if (total.status === "matching") return "Select all matching";
  return `Select all ${formatCount(total.count)}`;
}

function orderedActions(actions: SelectionBarAction[]) {
  return [
    ...actions.filter((action) => action.tone !== "destructive"),
    ...actions.filter((action) => action.tone === "destructive"),
  ];
}

export function SelectionBar({
  selection,
  onClear,
  actions,
  isHidden,
}: SelectionBarProps) {
  const label = selectionLabel(selection);
  const visibleActions = orderedActions(actions);

  return (
    <div
      data-selection-bar={isHidden ? undefined : ""}
      className={`bg-muted flex h-9 items-center border-b px-2${isHidden ? " hidden" : ""}`}
    >
      <span className="text-muted-foreground text-xs leading-none font-normal whitespace-nowrap">
        {label ?? (
          <span className="inline-flex items-center" role="status">
            <Spinner size="sm" variant="muted" />
            <span className="sr-only">Counting selected rows</span>
          </span>
        )}
      </span>
      {selection.status === "page" ? (
        <button
          type="button"
          className="text-link hover:text-link-hover ml-3 text-xs leading-none font-normal whitespace-nowrap hover:underline"
          onClick={selection.onSelectAll}
        >
          {selectAllLabel(selection.total)}
        </button>
      ) : null}
      {visibleActions.length > 0 ? (
        <div className="ml-4 flex items-center gap-2">
          {visibleActions.map((action) => {
            const Icon = action.icon;
            const button =
              action.tone === "destructive" ? (
                <button
                  key={action.id}
                  type="button"
                  className={destructiveButtonClassName}
                  disabled={action.isDisabled}
                  onClick={action.isDisabled ? undefined : action.onClick}
                >
                  {Icon ? (
                    <Icon size="sm" color="destructive" aria-hidden />
                  ) : null}
                  {action.label}
                </button>
              ) : (
                <Button
                  key={action.id}
                  type="button"
                  variant="outline"
                  size="sm"
                  text={action.label}
                  icon={action.icon ?? undefined}
                  iconColor="muted"
                  disabled={action.isDisabled}
                  onClick={action.onClick}
                />
              );

            if (action.isDisabled && action.disabledReason !== null) {
              return (
                <Tooltip
                  key={action.id}
                  label={action.disabledReason}
                  placement="top"
                >
                  {({ getTriggerProps }) => (
                    <span {...getTriggerProps()}>{button}</span>
                  )}
                </Tooltip>
              );
            }

            return button;
          })}
        </div>
      ) : null}
      <span className="ml-auto">
        <IconButton
          icon={X}
          label="Clear selection"
          variant="ghost"
          size="sm"
          onClick={onClear}
        />
      </span>
    </div>
  );
}

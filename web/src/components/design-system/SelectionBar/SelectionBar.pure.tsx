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

export function SelectionBar({
  selection,
  onClear,
  actions,
  isHidden,
}: SelectionBarProps) {
  const label = selectionLabel(selection);
  const hasActions = actions.length > 0;

  return (
    <div
      className={`pointer-events-none fixed inset-x-0 bottom-16 flex justify-center px-4${isHidden ? " hidden" : ""}`}
    >
      <div className="ring-dark-blue/20 dark:border-dark-blue/30 dark:ring-dark-blue/30 bg-background pointer-events-auto flex max-w-full flex-wrap items-center gap-2 rounded-lg border px-3 py-2 opacity-95 shadow-lg ring-2 backdrop-blur-md dark:shadow-none">
        <span className="text-sm font-bold whitespace-nowrap">
          {label ?? (
            <span className="inline-flex items-center" role="status">
              <Spinner size="sm" variant="muted" />
              <span className="sr-only">Counting selected rows</span>
            </span>
          )}
        </span>
        {selection.status === "page" ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            text={selectAllLabel(selection.total)}
            onClick={selection.onSelectAll}
          />
        ) : null}
        <IconButton
          icon={X}
          label="Clear selection"
          variant="ghost"
          size="md"
          onClick={onClear}
        />
        {hasActions ? (
          <span className="bg-border h-5 w-px" aria-hidden="true" />
        ) : null}
        {hasActions ? (
          <div className="flex flex-wrap items-center gap-2">
            {actions.map((action) => {
              const button = (
                <Button
                  key={action.id}
                  type="button"
                  variant="outline"
                  size="sm"
                  text={action.label}
                  icon={action.icon ?? undefined}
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
      </div>
    </div>
  );
}

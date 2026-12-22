import type { MouseEvent } from "react";

const CHECKBOX_SELECTOR = "[role='checkbox']";
const ACTIONS_BUTTON_SELECTOR = "button";

/**
 * Wraps a gateway table's primary row action so clicks in the checkbox or row
 * actions cell padding do not trigger it. Interactive targets inside other
 * cells (links, buttons, inputs) are already ignored by the design-system Table.
 */
export function createGatewayTableRowClickHandler<TRow>(
  onAction: (row: TRow) => void,
) {
  return (row: TRow, event?: MouseEvent) => {
    if (shouldIgnoreGatewayRowClick(event)) return;
    onAction(row);
  };
}

function shouldIgnoreGatewayRowClick(event?: MouseEvent) {
  if (!event) return false;
  if (!(event.target instanceof Element)) return false;
  const cell = event.target.closest("td");
  if (!cell) return false;
  if (cell.querySelector(CHECKBOX_SELECTOR)) return true;
  // The design-system Table always appends its actions/primary-action column last.
  return (
    cell === cell.parentElement?.lastElementChild &&
    Boolean(cell.querySelector(ACTIONS_BUTTON_SELECTOR))
  );
}

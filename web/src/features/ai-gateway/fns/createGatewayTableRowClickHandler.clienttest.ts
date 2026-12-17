import type { MouseEvent } from "react";
import { describe, expect, it, vi } from "vitest";

import { createGatewayTableRowClickHandler } from "@/src/features/ai-gateway/fns/createGatewayTableRowClickHandler";

function createRowCells() {
  const row = document.createElement("tr");

  const checkboxCell = document.createElement("td");
  const checkboxWrapper = document.createElement("div");
  const checkbox = document.createElement("button");
  checkbox.setAttribute("role", "checkbox");
  checkboxWrapper.appendChild(checkbox);
  checkboxCell.appendChild(checkboxWrapper);

  const dataCell = document.createElement("td");
  const dataText = document.createElement("span");
  dataText.textContent = "Default policy";
  dataCell.appendChild(dataText);

  const actionsCell = document.createElement("td");
  const actionsButton = document.createElement("button");
  actionsButton.setAttribute("aria-label", "Open actions menu");
  actionsCell.appendChild(actionsButton);

  row.append(checkboxCell, dataCell, actionsCell);
  return { checkboxCell, checkboxWrapper, dataCell, dataText, actionsCell };
}

function asMouseEvent(target: EventTarget) {
  return { target } as unknown as MouseEvent;
}

describe("createGatewayTableRowClickHandler", () => {
  it("invokes the action on data cell clicks and keyboard activation, and ignores checkbox and actions cell padding", () => {
    const onAction = vi.fn();
    const handleRowClick = createGatewayTableRowClickHandler<{ id: string }>(
      onAction,
    );
    const cells = createRowCells();
    const row = { id: "row-1" };

    handleRowClick(row, asMouseEvent(cells.checkboxCell));
    handleRowClick(row, asMouseEvent(cells.checkboxWrapper));
    handleRowClick(row, asMouseEvent(cells.actionsCell));
    expect(onAction).not.toHaveBeenCalled();

    handleRowClick(row, asMouseEvent(cells.dataText));
    handleRowClick(row, asMouseEvent(cells.dataCell));
    handleRowClick(row);
    expect(onAction).toHaveBeenCalledTimes(3);
    expect(onAction).toHaveBeenLastCalledWith(row);
  });
});

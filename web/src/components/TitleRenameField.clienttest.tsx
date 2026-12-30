import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { TitleRenameField } from "@/src/components/TitleRenameField";

it("keeps editing the title when Enter confirms an IME candidate", () => {
  const onRename = vi.fn();
  render(
    <TitleRenameField
      name="Latency"
      label="Dashboard name"
      onRename={onRename}
    />,
  );
  const field = screen.getByRole("textbox", { name: "Dashboard name" });
  field.focus();
  fireEvent.change(field, { target: { value: "東京" } });
  fireEvent.keyDown(field, { key: "Enter", keyCode: 229, isComposing: false });
  expect(field).toHaveFocus();
  expect(onRename).not.toHaveBeenCalled();

  fireEvent.change(field, { target: { value: "東京レイテンシ" } });
  fireEvent.keyDown(field, { key: "Enter" });
  expect(field).not.toHaveFocus();
  expect(onRename).toHaveBeenCalledWith("東京レイテンシ");
});

import { fireEvent, render, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import useCommandEnter from "./useCommandEnter";

it("leaves the Run All shortcut to the active dialog", () => {
  const runAll = vi.fn(() => Promise.resolve());
  renderHook(() => useCommandEnter(true, runAll));
  const { getByRole, rerender } = render(
    <div role="dialog">
      <textarea />
    </div>,
  );
  const shortcut = {
    key: "Enter",
    ...(navigator.userAgent.includes("Mac")
      ? { metaKey: true }
      : { ctrlKey: true }),
  };

  const allowed = fireEvent.keyDown(getByRole("textbox"), shortcut);
  expect(runAll).not.toHaveBeenCalled();
  expect(allowed).toBe(true);

  rerender(<textarea />);
  fireEvent.keyDown(getByRole("textbox"), shortcut);
  expect(runAll).toHaveBeenCalledOnce();
});

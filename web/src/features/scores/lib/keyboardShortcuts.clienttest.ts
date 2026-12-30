import { expect, it } from "vitest";
import { isCompleteShortcut } from "./keyboardShortcuts";

it("requires a fresh key press to complete the next annotation", () => {
  for (const modifier of [{ ctrlKey: true }, { metaKey: true }]) {
    const enter = (repeat = false) =>
      new KeyboardEvent("keydown", { key: "Enter", ...modifier, repeat });

    const keydowns = [enter(), enter(true), enter(true), enter()];
    expect(keydowns.map(isCompleteShortcut)).toEqual([
      true,
      false,
      false,
      true,
    ]);
  }
});

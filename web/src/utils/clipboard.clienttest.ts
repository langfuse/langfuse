import { expect, it } from "vitest";
import { copyTextToClipboard } from "./clipboard";

it("returns focus to the trigger and removes the temporary field when copy throws", async () => {
  const trigger = document.createElement("button");
  document.body.append(trigger);
  trigger.focus();

  const execCommand = Object.getOwnPropertyDescriptor(document, "execCommand");
  Object.defineProperty(document, "execCommand", {
    configurable: true,
    value: () => {
      throw new DOMException("Copy unavailable", "NotAllowedError");
    },
  });

  try {
    await expect(
      copyTextToClipboard("example", { requireSuccess: true }),
    ).rejects.toThrow("Couldn't copy to clipboard");

    expect(document.activeElement).toBe(trigger);
    expect(document.querySelector("textarea")).toBeNull();
  } finally {
    trigger.remove();
    if (execCommand) {
      Object.defineProperty(document, "execCommand", execCommand);
    } else {
      Reflect.deleteProperty(document, "execCommand");
    }
  }
});

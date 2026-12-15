import { afterEach, describe, expect, it } from "vitest";
import {
  getCacheKey,
  getModelNameKey,
  getModelProviderKey,
  WINDOW_IDS_KEY,
} from "./keys";
import {
  clearAllPlaygroundData,
  cloneWindowState,
  removeWindowState,
} from "./windowStorage";

const seedWindow = (windowId: string) => {
  sessionStorage.setItem(
    getCacheKey(windowId),
    JSON.stringify({ messages: [] }),
  );
  localStorage.setItem(getModelNameKey(windowId), JSON.stringify("gpt-4o"));
  localStorage.setItem(getModelProviderKey(windowId), JSON.stringify("openai"));
};

const windowKeysLeft = (windowId: string) =>
  [
    sessionStorage.getItem(getCacheKey(windowId)),
    localStorage.getItem(getModelNameKey(windowId)),
    localStorage.getItem(getModelProviderKey(windowId)),
  ].filter((value) => value !== null);

describe("playground window storage", () => {
  afterEach(() => {
    sessionStorage.clear();
    localStorage.clear();
  });

  it("removes every listed window's cache and model keys, and nothing else, on reset", () => {
    sessionStorage.setItem(WINDOW_IDS_KEY, JSON.stringify(["a", "b"]));
    seedWindow("a");
    seedWindow("b");
    // Not listed for this tab: another tab's window and the model the eval
    // and experiment forms remember under the unsuffixed key.
    seedWindow("other-tab");
    localStorage.setItem(getModelNameKey(""), JSON.stringify("claude"));

    clearAllPlaygroundData();

    expect(sessionStorage.getItem(WINDOW_IDS_KEY)).toBeNull();
    expect(windowKeysLeft("a")).toEqual([]);
    expect(windowKeysLeft("b")).toEqual([]);
    expect(windowKeysLeft("other-tab")).toHaveLength(3);
    expect(localStorage.getItem(getModelNameKey(""))).toBe('"claude"');
  });

  it("removes a closed window's model keys from localStorage", () => {
    seedWindow("a");

    removeWindowState("a");

    expect(windowKeysLeft("a")).toEqual([]);
  });

  it("copies the persisted model selection when cloning a window", () => {
    seedWindow("source");

    cloneWindowState("source", "copy");

    expect(localStorage.getItem(getModelNameKey("copy"))).toBe('"gpt-4o"');
    expect(localStorage.getItem(getModelProviderKey("copy"))).toBe('"openai"');
  });
});

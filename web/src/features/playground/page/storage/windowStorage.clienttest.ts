import { clearAllPlaygroundData } from "@/src/features/playground/page/storage/windowStorage";
import {
  WINDOW_IDS_KEY,
  getCacheKey,
  getModelNameKey,
  getModelProviderKey,
} from "@/src/features/playground/page/storage/keys";

describe("clearAllPlaygroundData", () => {
  it("removes the cached state and models of this tab's windows", () => {
    // Used by eval model selection, which calls useModelParams without a window
    localStorage.setItem(getModelNameKey(""), '"gpt-4o"');
    sessionStorage.setItem(WINDOW_IDS_KEY, JSON.stringify(["w1", "w2"]));
    for (const windowId of ["w1", "w2"]) {
      sessionStorage.setItem(getCacheKey(windowId), "{}");
      localStorage.setItem(getModelNameKey(windowId), '"gpt-4o"');
      localStorage.setItem(getModelProviderKey(windowId), '"openai"');
    }

    clearAllPlaygroundData();

    expect(Object.keys(sessionStorage)).toEqual([]);
    expect(Object.keys(localStorage)).toEqual([getModelNameKey("")]);
  });
});

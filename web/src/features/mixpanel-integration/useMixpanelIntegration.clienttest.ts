// @vitest-environment node

import { getMixpanelStatus } from "./useMixpanelIntegration";

describe("getMixpanelStatus", () => {
  it.each([
    [null, "inactive"],
    [{ enabled: true, lastError: null }, "active"],
    [{ enabled: false, lastError: null }, "inactive"],
    [
      { enabled: false, lastError: "Mixpanel API error: 403 Forbidden" },
      "error",
    ],
  ])("maps %o to %s", (config, expected) => {
    expect(getMixpanelStatus(config)).toBe(expected);
  });
});

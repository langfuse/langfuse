// @vitest-environment node

import { shouldUseWidgetSSE } from "@/src/features/widgets/utils";

describe("shouldUseWidgetSSE", () => {
  it("should enable SSE on the v4 beta v2 path", () => {
    expect(
      shouldUseWidgetSSE({
        isV4Enabled: true,
        version: "v2",
      }),
    ).toBe(true);
  });

  it("should disable SSE when v4 beta is off", () => {
    expect(
      shouldUseWidgetSSE({
        isV4Enabled: false,
        version: "v2",
      }),
    ).toBe(false);
  });

  it("should disable SSE for non-v4 query versions", () => {
    expect(
      shouldUseWidgetSSE({
        isV4Enabled: true,
        version: "v1",
      }),
    ).toBe(false);
  });
});

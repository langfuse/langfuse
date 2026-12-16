import { describe, expect, it } from "vitest";
import { buildUsageBreakdownUrl } from "./usageBreakdownUrl";

describe("buildUsageBreakdownUrl", () => {
  it("builds the billing page URL with the project param and section anchor", () => {
    expect(
      buildUsageBreakdownUrl({
        baseUrl: "https://cloud.langfuse.com/",
        orgId: "org-1",
        projectId: "proj 1",
      }),
    ).toBe(
      "https://cloud.langfuse.com/organization/org-1/settings/billing?projectId=proj%201#usage-by-project",
    );
    expect(buildUsageBreakdownUrl({ orgId: "org-1" })).toBe(
      "/organization/org-1/settings/billing#usage-by-project",
    );
  });
});

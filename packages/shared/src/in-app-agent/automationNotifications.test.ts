import { describe, expect, it } from "vitest";
import {
  HaloAutomationCreateNotificationArgsSchema,
  isSafeNotificationLink,
} from "./automationNotifications";

describe("HaloAutomationCreateNotificationArgsSchema", () => {
  it("accepts valid notification args with report block refs and relative link", () => {
    const parsed = HaloAutomationCreateNotificationArgsSchema.safeParse({
      title: "Daily error digest",
      text: "Error rate increased by 2.1%.",
      link: "/project/proj-1/reports/rep-1",
      reportBlocks: [
        {
          reportId: "rep-1",
          documentId: "main",
          blockId: "blk-chart-1",
          caption: "Error trend",
        },
      ],
    });
    expect(parsed.success).toBe(true);
  });

  it("rejects unsafe links such as javascript: or protocol-relative URLs", () => {
    expect(isSafeNotificationLink("javascript:alert(1)")).toBe(false);
    expect(isSafeNotificationLink("//evil.example/path")).toBe(false);
    expect(
      isSafeNotificationLink("https://cloud.langfuse.com/project/p1"),
    ).toBe(true);
    expect(isSafeNotificationLink("/project/p1/reports/r1")).toBe(true);

    const parsed = HaloAutomationCreateNotificationArgsSchema.safeParse({
      title: "Digest",
      text: "Summary",
      link: "javascript:alert(1)",
    });
    expect(parsed.success).toBe(false);
  });
});

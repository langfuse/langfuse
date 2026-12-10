import { describe, expect, it } from "vitest";
import {
  appRequestSchema,
  isAppMessage,
  readAppSearch,
  writeAppSearch,
} from "./runtime";

describe("app host navigation and envelopes", () => {
  it("round-trips app query state without exposing or overwriting host state", () => {
    const host = "?peek=trace-1&app_page=orders&app_filter=old";
    expect(readAppSearch(host)).toBe("?page=orders&filter=old");
    const next = writeAppSearch(
      host,
      "?page=detail&order=a%26b&peek=app-owned",
    );
    expect(new URLSearchParams(next).get("peek")).toBe("trace-1");
    expect(readAppSearch(next)).toBe("?page=detail&order=a%26b&peek=app-owned");
    expect(writeAppSearch(next, "")).toBe("?peek=trace-1");
    expect(() => writeAppSearch(host, "https://example.com/path")).toThrow();
    expect(() => writeAppSearch(host, "?x=1#other")).toThrow();
  });

  it("fails closed on oversized, cyclic and authority-bearing request envelopes", () => {
    const base = {
      protocol: "langfuse-app/v1",
      type: "request",
      channelId: "channel",
      requestId: "request",
      method: "project.get",
      params: {},
    };
    expect(appRequestSchema.safeParse(base).success).toBe(true);
    expect(
      appRequestSchema.safeParse({ ...base, projectId: "other" }).success,
    ).toBe(false);
    expect(isAppMessage({ ...base, params: "x".repeat(65_536) })).toBe(false);
    const cyclic: Record<string, unknown> = { protocol: "langfuse-app/v1" };
    cyclic.self = cyclic;
    expect(isAppMessage(cyclic)).toBe(false);
  });
});

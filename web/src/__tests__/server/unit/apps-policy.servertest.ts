import { describe, expect, it } from "vitest";
import {
  isAppsUserAllowed,
  isSameOriginAppRequest,
} from "@/src/features/apps/server/policy";

describe("internal Apps access", () => {
  it("requires Cloud and an explicit authenticated user ID, independently of email", () => {
    expect(
      isAppsUserAllowed({
        userId: "employee",
        cloudRegion: "EU",
        allowedUserIds: "employee,other",
      }),
    ).toBe(true);
    expect(
      isAppsUserAllowed({
        userId: "employee",
        cloudRegion: undefined,
        allowedUserIds: "employee",
      }),
    ).toBe(false);
    expect(
      isAppsUserAllowed({
        userId: "employee",
        cloudRegion: "EU",
        allowedUserIds: "",
      }),
    ).toBe(false);
    expect(
      isAppsUserAllowed({
        userId: "employee",
        cloudRegion: "EU",
        allowedUserIds: "employee-other",
      }),
    ).toBe(false);
    expect(
      isAppsUserAllowed({
        userId: undefined,
        cloudRegion: "EU",
        allowedUserIds: "employee",
      }),
    ).toBe(false);
  });
  it("rejects opaque, missing, and foreign origins on credentialed app calls", () => {
    expect(
      isSameOriginAppRequest("https://example.test", "https://example.test"),
    ).toBe(true);
    expect(isSameOriginAppRequest(undefined, "https://example.test")).toBe(
      false,
    );
    expect(isSameOriginAppRequest("null", "https://example.test")).toBe(false);
    expect(
      isSameOriginAppRequest("https://other.test", "https://example.test"),
    ).toBe(false);
    expect(
      isSameOriginAppRequest(
        "https://example.test:444",
        "https://example.test",
      ),
    ).toBe(false);
  });
});

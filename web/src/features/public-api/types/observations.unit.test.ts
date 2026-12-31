import { describe, expect, it } from "vitest";
import { GetObservationsV2Query } from "./observations";

describe("GetObservationsV2Query limit", () => {
  it("rejects limit=0", () => {
    expect(GetObservationsV2Query.safeParse({ limit: "0" }).success).toBe(false);
  });

  it("accepts a positive limit", () => {
    const result = GetObservationsV2Query.safeParse({ limit: "1" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.limit).toBe(1);
    }
  });
});

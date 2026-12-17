// @vitest-environment node
import { describe, expect, it } from "vitest";
import { changeText, previousRange } from "./periodChange";

describe("period change", () => {
  it("takes the window of equal length that ends where the range starts", () => {
    expect(
      previousRange({
        from: new Date("2026-12-08T00:00:00Z"),
        to: new Date("2026-12-15T00:00:00Z"),
      }),
    ).toEqual({
      from: new Date("2026-12-01T00:00:00Z"),
      to: new Date("2026-12-08T00:00:00Z"),
    });
  });

  it("signs a whole percent or a plain difference, with a real minus sign", () => {
    expect(changeText(112, 100, "percent")).toBe("+12%");
    expect(changeText(92, 100, "percent")).toBe("−8%");
    expect(changeText(100, 100, "percent")).toBe("0%");
    expect(changeText(999, 1000, "percent")).toBe("0%");
    expect(changeText(5, 3, "count")).toBe("+2");
    expect(changeText(2, 3, "count")).toBe("−1");
    expect(changeText(3, 3, "count")).toBe("0");
  });

  it("gives nothing when the previous value is 0 or either value is unknown", () => {
    expect(changeText(5, 0, "percent")).toBeNull();
    expect(changeText(5, null, "percent")).toBeNull();
    expect(changeText(5, undefined, "count")).toBeNull();
    expect(changeText(null, 5, "percent")).toBeNull();
  });
});

// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  changeText,
  changeTone,
  pointsChange,
  previousRange,
} from "./periodChange";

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

  it("signs a rate change in points, also from a previous rate of 0", () => {
    expect(pointsChange(0.005, 0.0019)).toBe("+0.3 pts");
    expect(pointsChange(0.01, 0.025)).toBe("−1.5 pts");
    expect(pointsChange(0.02, 0)).toBe("+2 pts");
    expect(pointsChange(0.01, 0.01)).toBe("0 pts");
    expect(pointsChange(0.01, null)).toBeNull();
  });

  it("reads a change as good or bad by which direction is better", () => {
    expect(changeTone("+12%", "more")).toBe("good");
    expect(changeTone("−8%", "more")).toBe("bad");
    expect(changeTone("+12%", "less")).toBe("bad");
    expect(changeTone("−8%", "less")).toBe("good");
    expect(changeTone("0%", "less")).toBeNull();
  });

  it("gives nothing when the previous value is 0 or either value is unknown", () => {
    expect(changeText(5, 0, "percent")).toBeNull();
    expect(changeText(5, null, "percent")).toBeNull();
    expect(changeText(5, undefined, "count")).toBeNull();
    expect(changeText(null, 5, "percent")).toBeNull();
  });
});

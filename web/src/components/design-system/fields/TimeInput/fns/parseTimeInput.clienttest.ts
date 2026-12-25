import { describe, expect, it } from "vitest";
import { parseTimeInput } from "./parseTimeInput.pure";

describe("parseTimeInput", () => {
  it("normalizes 24-hour times to HH:mm", () => {
    expect(parseTimeInput("14:45")).toBe("14:45");
    expect(parseTimeInput("9:05")).toBe("09:05");
    expect(parseTimeInput("0:00")).toBe("00:00");
    expect(parseTimeInput("23:59")).toBe("23:59");
    expect(parseTimeInput("9")).toBe("09:00");
    expect(parseTimeInput("1430")).toBe("14:30");
    expect(parseTimeInput("930")).toBe("09:30");
  });

  it("normalizes 12-hour am/pm input to 24-hour HH:mm", () => {
    expect(parseTimeInput("2:45 pm")).toBe("14:45");
    expect(parseTimeInput("12:00 am")).toBe("00:00");
    expect(parseTimeInput("12:30 pm")).toBe("12:30");
    expect(parseTimeInput("9am")).toBe("09:00");
  });

  it("returns null for out-of-range or invalid values", () => {
    expect(parseTimeInput("")).toBeNull();
    expect(parseTimeInput("24:00")).toBeNull();
    expect(parseTimeInput("12:60")).toBeNull();
    expect(parseTimeInput("13:00 pm")).toBeNull();
    expect(parseTimeInput("noon")).toBeNull();
  });
});

import { describe, expect, it } from "vitest";

import { InvalidRequestError } from "../errors/InvalidRequestError";
import { parseTimeWindow } from "./timeWindow";

const maxSpanMs = 7 * 86_400_000;

describe("parseTimeWindow", () => {
  it("accepts date strings up to the span cap", () => {
    expect(
      parseTimeWindow(
        { from: "2026-01-01T00:00:00Z", to: "2026-01-08T00:00:00Z" },
        { maxSpanMs },
      ),
    ).toEqual({
      from: new Date("2026-01-01T00:00:00Z"),
      to: new Date("2026-01-08T00:00:00Z"),
      end: "exclusive",
    });
  });

  it("accepts from == to only as an inclusive window", () => {
    const instant = {
      from: "2026-01-01T00:00:00Z",
      to: "2026-01-01T00:00:00Z",
    };
    expect(parseTimeWindow(instant, { maxSpanMs, end: "inclusive" })).toEqual({
      from: new Date(instant.from),
      to: new Date(instant.to),
      end: "inclusive",
    });
    expect(() => parseTimeWindow(instant, { maxSpanMs })).toThrow(
      "Choose an end time after the start time.",
    );
  });

  it.each([
    {
      check: "from >= to",
      to: "2026-01-01T00:00:00Z",
      message: "Choose an end time after the start time.",
    },
    {
      check: "span > maxSpanMs",
      to: "2026-01-08T00:00:00.001Z",
      message: "Select a time range of at most 7 days.",
    },
    {
      check: "a date after 9999-12-31",
      to: "+010000-01-01T00:00:00Z",
      message: "Choose a date between the years 0000 and 9999.",
    },
    {
      check: "a date before year 0000",
      from: "-000001-12-31T00:00:00Z",
      to: "2026-01-01T00:00:00Z",
      message: "Choose a date between the years 0000 and 9999.",
    },
  ])("rejects $check with a 400", ({ from, to, message }) => {
    const parse = () =>
      parseTimeWindow(
        { from: from ?? "2026-01-01T00:00:00Z", to },
        { maxSpanMs },
      );
    expect(parse).toThrow(InvalidRequestError);
    expect(parse).toThrow(message);
  });
});

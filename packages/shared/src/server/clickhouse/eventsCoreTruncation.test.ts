import { describe, expect, it } from "vitest";

import {
  EVENTS_CORE_TRUNCATION_LIMIT,
  metadataFilterIsEventsCoreSafe,
} from "./eventsCoreTruncation";

describe("metadataFilterIsEventsCoreSafe", () => {
  it("routes operators outside the allow-list to events_full", () => {
    expect(metadataFilterIsEventsCoreSafe("contains", "x")).toBe(false);
    expect(metadataFilterIsEventsCoreSafe("ends with", "x")).toBe(false);
    expect(metadataFilterIsEventsCoreSafe("matches", "x")).toBe(false);
  });

  it("keeps emptiness and presence operators on events_core whatever the value", () => {
    for (const operator of [
      "is null",
      "is not null",
      "is set",
      "is not set",
    ] as const) {
      expect(metadataFilterIsEventsCoreSafe(operator, undefined)).toBe(true);
      expect(
        metadataFilterIsEventsCoreSafe(
          operator,
          "x".repeat(EVENTS_CORE_TRUNCATION_LIMIT + 50),
        ),
      ).toBe(true);
    }
  });

  it("treats non-string values as short, so numeric and boolean comparisons stay", () => {
    expect(metadataFilterIsEventsCoreSafe("=", 42)).toBe(true);
    expect(metadataFilterIsEventsCoreSafe("<>", true)).toBe(true);
    expect(metadataFilterIsEventsCoreSafe(">", EVENTS_CORE_TRUNCATION_LIMIT)).toBe(
      true,
    );
    expect(metadataFilterIsEventsCoreSafe("is null", null)).toBe(true);
  });

  it("keeps empty string values on events_core", () => {
    expect(metadataFilterIsEventsCoreSafe("=", "")).toBe(true);
    expect(metadataFilterIsEventsCoreSafe("starts with", "")).toBe(true);
    expect(metadataFilterIsEventsCoreSafe("<>", "")).toBe(true);
    expect(metadataFilterIsEventsCoreSafe(">", "")).toBe(true);
  });

  it("guards `starts with` at the retained prefix length", () => {
    expect(
      metadataFilterIsEventsCoreSafe(
        "starts with",
        "x".repeat(EVENTS_CORE_TRUNCATION_LIMIT),
      ),
    ).toBe(true);
    expect(
      metadataFilterIsEventsCoreSafe(
        "starts with",
        "x".repeat(EVENTS_CORE_TRUNCATION_LIMIT + 1),
      ),
    ).toBe(false);
  });

  it("guards `=` below the retained prefix length", () => {
    expect(
      metadataFilterIsEventsCoreSafe(
        "=",
        "x".repeat(EVENTS_CORE_TRUNCATION_LIMIT - 1),
      ),
    ).toBe(true);
    expect(
      metadataFilterIsEventsCoreSafe("=", "x".repeat(EVENTS_CORE_TRUNCATION_LIMIT)),
    ).toBe(false);
  });

  // A string value on a comparison operator is compared against the truncated
  // metadata_values element, so a 200-code-point value can meet — and sort equal
  // to — a longer stored value that was cut to 200. All of them share the `=`
  // guard, otherwise the filter answers against events_core with a different
  // result than events_full would give.
  it("guards string values on `<>` and the ordering operators", () => {
    for (const operator of ["<>", ">", "<", ">=", "<="] as const) {
      expect(
        metadataFilterIsEventsCoreSafe(
          operator,
          "x".repeat(EVENTS_CORE_TRUNCATION_LIMIT),
        ),
      ).toBe(false);
      expect(
        metadataFilterIsEventsCoreSafe(
          operator,
          "x".repeat(EVENTS_CORE_TRUNCATION_LIMIT + 50),
        ),
      ).toBe(false);
      expect(
        metadataFilterIsEventsCoreSafe(
          operator,
          "x".repeat(EVENTS_CORE_TRUNCATION_LIMIT - 1),
        ),
      ).toBe(true);
    }
  });

  it("counts code points rather than UTF-16 units", () => {
    // 200 astral code points are 400 UTF-16 units, so a String#length check
    // would already reject a value that fits the retained prefix.
    expect(
      metadataFilterIsEventsCoreSafe(
        "<>",
        "\u{1F600}".repeat(EVENTS_CORE_TRUNCATION_LIMIT - 1),
      ),
    ).toBe(true);
    expect(
      metadataFilterIsEventsCoreSafe(
        "<>",
        "\u{1F600}".repeat(EVENTS_CORE_TRUNCATION_LIMIT),
      ),
    ).toBe(false);
  });
});

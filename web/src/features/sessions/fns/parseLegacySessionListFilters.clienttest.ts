import { encodeFiltersGeneric } from "@langfuse/shared";
import { expect, it } from "vitest";
import { SESSION_DETAIL_SYSTEM_PRESETS } from "../session-detail-presets";
import { parseLegacySessionListFilters } from "./parseLegacySessionListFilters";

it.each(SESSION_DETAIL_SYSTEM_PRESETS)(
  "restores the filters for $name from a saved preset or a bookmarked URL",
  ({ filters }) => {
    expect(parseLegacySessionListFilters(filters)).toEqual(filters);
    expect(
      parseLegacySessionListFilters(encodeFiltersGeneric(filters)),
    ).toEqual(filters);
  },
);

it("rejects filters for unknown columns instead of opening an unfiltered view", () => {
  expect(
    parseLegacySessionListFilters([
      { column: "unknown", type: "boolean", operator: "=", value: true },
    ]),
  ).toBeNull();
});

import { describe, expect, it } from "vitest";
import type { ObservationType } from "@langfuse/shared";
import { getDefaultObservationTypes } from "./defaultObservationTypes";

describe("default observation types", () => {
  const defaults: ObservationType[] = ["GENERATION", "TOOL"];

  it("keeps spans out of the ordinary observations table", () => {
    expect(getDefaultObservationTypes(defaults, {})).toEqual(defaults);
  });

  it.each([{ promptName: "support" }, { promptVersion: 2 }])(
    "includes prompt-linked spans for %j",
    (scope) => {
      expect(getDefaultObservationTypes(defaults, scope)).toEqual([
        ...defaults,
        "SPAN",
      ]);
    },
  );
});

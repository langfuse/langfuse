import { expect, it } from "vitest";

import { extractVariableMappingValue } from "./extractVariableMappingValue";

it("distinguishes empty JSONPath matches from missing sample fields", () => {
  const sample = { input: { text: "", label: null, count: 0, active: false } };
  const preview = (path: string) =>
    extractVariableMappingValue(sample, "input", path);

  expect(preview("$.text")).toEqual({ value: "", error: null });
  expect(preview("$.label")).toEqual({ value: "", error: null });
  expect(preview("$.count")).toEqual({ value: "0", error: null });
  expect(preview("$.active")).toEqual({ value: "false", error: null });
  expect(preview("$.missing").error?.message).toBe(
    "This JSONPath does not match the selected sample.",
  );
});

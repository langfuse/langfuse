import { expect, it } from "vitest";
import { maxJsonStringLength } from "./stringifyWithSizeHint";

it("measures the longest remaining key or value across a trace upload", () => {
  const trace = {
    input: "data:image/png;base64,AAAA",
    output: ["🌍".repeat(10)],
  };
  const events = [
    { body: trace },
    { body: { metadata: { ["k".repeat(18)]: 1 } } },
  ];

  trace.input = "media-ref";
  expect(maxJsonStringLength(events)).toBe(20);
  trace.output = [];
  expect(maxJsonStringLength(events)).toBe(18);
});

import { describe, expect, it } from "vitest";
import { facetTestOutcome } from "./facetTest";
import { TopicInputTooLarge } from "./llm/models";

describe("facetTestOutcome", () => {
  const categories = ["Billing", "Bug"];

  it("reads answers as stored summaries would and skips oversized traces", () => {
    expect(
      facetTestOutcome(
        {
          output: {
            status: "applicable",
            summary: " Refund request ",
            label: "Billing",
          },
        },
        categories,
      ),
    ).toEqual({
      status: "done",
      summary: "Refund request",
      label: "Billing",
      outcome: "applicable",
      reason: null,
    });
    expect(
      facetTestOutcome(
        { output: { status: "applicable", summary: " ", label: "Bug" } },
        categories,
      ),
    ).toMatchObject({
      status: "done",
      summary: "",
      label: null,
      outcome: "insufficient_input",
    });
    expect(
      facetTestOutcome(
        { output: { status: "applicable", summary: "x", label: "Other" } },
        categories,
      ).status,
    ).toBe("failed");
    expect(
      facetTestOutcome(
        { error: new TopicInputTooLarge(600_000, 500_000) },
        categories,
      ),
    ).toMatchObject({ status: "skipped", outcome: null });
  });
});

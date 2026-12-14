import { describe, expect, it } from "vitest";

import { planPickerButtons } from "./planPickerButtons";

describe("planPickerButtons", () => {
  it("names the change and lets the close button keep the current plan", () => {
    expect(planPickerButtons("downgrade", "Pro", "Core")).toEqual({
      primary: { label: "Downgrade to Core", disabledReason: null },
      closeLabel: "Keep Pro",
    });
  });

  it("offers no change for the current plan or the plan already scheduled", () => {
    expect(planPickerButtons("none", "Pro", "Pro")).toEqual({
      primary: null,
      closeLabel: "Close",
    });
    expect(planPickerButtons("scheduled", "Pro", "Core").primary).toBeNull();
  });

  it("undoes a scheduled switch or cancellation with one Keep button", () => {
    expect(planPickerButtons("keep", "Team", "Team")).toEqual({
      primary: { label: "Keep Team", disabledReason: null },
      closeLabel: "Close",
    });
    expect(planPickerButtons("reactivate", "Pro", "Pro").primary?.label).toBe(
      "Keep Pro",
    );
  });

  it("disables the change and says why when the payment method is missing", () => {
    expect(
      planPickerButtons("payment-method-required", "Pro", "Team").primary
        ?.disabledReason,
    ).toMatch(/Payment method required/);
  });
});

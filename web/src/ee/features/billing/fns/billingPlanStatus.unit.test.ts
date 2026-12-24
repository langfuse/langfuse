import { describe, expect, it } from "vitest";

import { billingPlanStatus } from "./billingPlanStatus";

const paid = {
  plan: "cloud:pro",
  isActivating: false,
  hasActiveSubscription: true,
  hasSubscriptionInfo: true,
  hasValidPaymentMethod: true,
  cancellationDate: undefined,
  planSwitchDate: undefined,
};
const dec26 = new Date("2026-12-26T12:00:00.000Z");

describe("billingPlanStatus", () => {
  it("says Active for a paid plan with nothing scheduled", () => {
    expect(billingPlanStatus(paid)?.label).toBe("Active");
  });

  it("shows no badge while a plan is being activated after checkout", () => {
    expect(
      billingPlanStatus({
        ...paid,
        plan: "cloud:hobby",
        isActivating: true,
        hasActiveSubscription: false,
      }),
    ).toBeNull();
  });

  it("shows no badge on a paid plan until its subscription details have loaded", () => {
    expect(
      billingPlanStatus({
        ...paid,
        hasSubscriptionInfo: false,
        hasValidPaymentMethod: false,
      }),
    ).toBeNull();
  });

  it("puts a missing payment method above a scheduled end or switch", () => {
    expect(
      billingPlanStatus({
        ...paid,
        hasValidPaymentMethod: false,
        cancellationDate: dec26,
        planSwitchDate: dec26,
      })?.label,
    ).toBe("Payment needed");
  });

  it("puts a scheduled end above a scheduled switch", () => {
    expect(
      billingPlanStatus({
        ...paid,
        cancellationDate: dec26,
        planSwitchDate: dec26,
      })?.label,
    ).toBe("Ends Dec 26");
    expect(billingPlanStatus({ ...paid, planSwitchDate: dec26 })?.label).toBe(
      "Switches Dec 26",
    );
  });

  it("says Trial or Free whatever else is known", () => {
    expect(
      billingPlanStatus({ ...paid, plan: "cloud:enterprise-trial" })?.label,
    ).toBe("Trial");
    expect(
      billingPlanStatus({
        ...paid,
        plan: "cloud:hobby",
        hasActiveSubscription: false,
        hasSubscriptionInfo: false,
      })?.label,
    ).toBe("Free");
  });
});

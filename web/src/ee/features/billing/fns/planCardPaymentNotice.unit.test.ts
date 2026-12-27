import { describe, expect, it } from "vitest";

import { planCardPaymentNotice } from "./planCardPaymentNotice";

const loaded = {
  canManageSubscription: true,
  isLoading: false,
  hasSubscriptionInfo: true,
  hasValidPaymentMethod: true,
};

describe("planCardPaymentNotice", () => {
  it("says nothing for a subscription with a valid payment method", () => {
    expect(planCardPaymentNotice(loaded)).toBeNull();
  });

  it("reports a missing payment method once the details have loaded", () => {
    expect(
      planCardPaymentNotice({ ...loaded, hasValidPaymentMethod: false }),
    ).toBe("payment-method-invalid");
  });

  it("reports details that failed to load, not a missing payment method", () => {
    expect(
      planCardPaymentNotice({
        ...loaded,
        hasSubscriptionInfo: false,
        hasValidPaymentMethod: false,
      }),
    ).toBe("details-unavailable");
  });

  it("says nothing while the details load", () => {
    expect(
      planCardPaymentNotice({
        ...loaded,
        isLoading: true,
        hasSubscriptionInfo: false,
        hasValidPaymentMethod: false,
      }),
    ).toBeNull();
  });

  it("says nothing for an organization without a subscription to manage", () => {
    expect(
      planCardPaymentNotice({
        ...loaded,
        canManageSubscription: false,
        hasSubscriptionInfo: false,
        hasValidPaymentMethod: false,
      }),
    ).toBeNull();
  });
});

import { chbPlanChangeState } from "@/src/ee/features/billing/fns/chbPlanChangeState";
import { CHB_ACTIVATION_MAX_POLLS } from "@/src/ee/features/billing/utils/chbCheckoutActivation";

describe("chbPlanChangeState", () => {
  it("waits while the gateway has not confirmed the new plan", () => {
    expect(
      chbPlanChangeState({
        isTargetReached: false,
        polls: 3,
        isPolling: false,
      }),
    ).toBe("activating");
  });

  it("is activated once the organization is on the new plan", () => {
    expect(
      chbPlanChangeState({ isTargetReached: true, polls: 3, isPolling: false }),
    ).toBe("activated");
  });

  it("stops waiting after the polling window and says it is not confirmed", () => {
    expect(
      chbPlanChangeState({
        isTargetReached: false,
        polls: CHB_ACTIVATION_MAX_POLLS,
        isPolling: false,
      }),
    ).toBe("unconfirmed");
  });

  it("says nothing when the plan was reached before this visit waited, as on a reload", () => {
    expect(
      chbPlanChangeState({ isTargetReached: true, polls: 0, isPolling: false }),
    ).toBeNull();
  });
});

import { describe, expect, it } from "vitest";

import {
  CHB_ACTIVATION_MAX_POLLS,
  resolveChbCheckoutActivationState,
} from "@/src/ee/features/billing/utils/chbCheckoutActivation";

const pendingPayment = { attachedPlanId: "ap_1", paymentStatus: "pending" };
const activePayment = { attachedPlanId: "ap_1", paymentStatus: "active" };

describe("resolveChbCheckoutActivationState", () => {
  it.each([
    {
      case: "keeps waiting while the first payment is pending",
      chb: pendingPayment,
      polls: 3,
      isPolling: false,
      expected: "activating",
    },
    {
      case: "confirms a plan that became active during this visit",
      chb: activePayment,
      polls: 3,
      isPolling: false,
      expected: "activated",
    },
    {
      case: "confirms a plan that became active during the first poll",
      chb: activePayment,
      polls: 0,
      isPolling: true,
      expected: "activated",
    },
    {
      case: "stays silent for a plan that was active before this visit",
      chb: activePayment,
      polls: 0,
      isPolling: false,
      expected: null,
    },
    {
      case: "hands over once polling ran out without a paid plan",
      chb: pendingPayment,
      polls: CHB_ACTIVATION_MAX_POLLS,
      isPolling: false,
      expected: "unconfirmed",
    },
  ])("$case", ({ chb, polls, isPolling, expected }) => {
    expect(resolveChbCheckoutActivationState({ chb, polls, isPolling })).toBe(
      expected,
    );
  });
});

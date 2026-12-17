import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useBillingInformation } from "@/src/ee/features/billing/components/useBillingInformation";
import { useQueryOrganization } from "@/src/features/organizations/hooks";
import { useHasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";

const { mockGetSubscriptionInfo } = vi.hoisted(() => ({
  mockGetSubscriptionInfo: vi.fn(),
}));

vi.mock("@/src/features/organizations/hooks", () => ({
  useQueryOrganization: vi.fn(),
}));

vi.mock("@/src/features/rbac/utils/checkOrganizationAccess", () => ({
  useHasOrganizationAccess: vi.fn(),
}));

vi.mock("@/src/utils/api", () => ({
  api: {
    cloudBilling: {
      getSubscriptionInfo: {
        useQuery: (input: unknown, options: unknown) =>
          mockGetSubscriptionInfo(input, options),
      },
    },
  },
}));

describe("useBillingInformation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useQueryOrganization).mockReturnValue({
      id: "org-1",
      name: "Seed Org",
      plan: "cloud:team",
    } as ReturnType<typeof useQueryOrganization>);
    mockGetSubscriptionInfo.mockReturnValue({
      data: undefined,
      isLoading: false,
    });
  });

  it("gates cloudBilling.getSubscriptionInfo on langfuseCloudBilling:CRUD access", () => {
    vi.mocked(useHasOrganizationAccess).mockReturnValue(false);

    const { rerender } = renderHook(() => useBillingInformation());

    expect(useHasOrganizationAccess).toHaveBeenCalledWith({
      organizationId: "org-1",
      scope: "langfuseCloudBilling:CRUD",
    });
    expect(mockGetSubscriptionInfo).toHaveBeenLastCalledWith(
      { orgId: "org-1" },
      expect.objectContaining({ enabled: false }),
    );

    vi.mocked(useHasOrganizationAccess).mockReturnValue(true);
    rerender();

    expect(mockGetSubscriptionInfo).toHaveBeenLastCalledWith(
      { orgId: "org-1" },
      expect.objectContaining({ enabled: true }),
    );
  });

  // Stripe timestamps, and so a migration's start, fall on whole seconds.
  const inDays = (days: number) =>
    new Date(
      Math.floor((Date.now() + days * 24 * 60 * 60 * 1000) / 1000) * 1000,
    );

  const scheduleMove = ({
    startDate,
    cancelAt,
  }: {
    startDate: Date;
    cancelAt: Date;
  }) => {
    vi.mocked(useHasOrganizationAccess).mockReturnValue(true);
    vi.mocked(useQueryOrganization).mockReturnValue({
      id: "org-1",
      name: "Seed Org",
      plan: "cloud:team",
      cloudConfig: {
        stripe: {
          customerId: "cus_1",
          activeSubscriptionId: "sub_1",
          activeProductId: "prod_1",
        },
        migration: {
          status: "scheduled",
          chbOrganizationId: "4f1c2d3e-5a6b-4c7d-8e9f-0a1b2c3d4e5f",
          planCode: "LANGFUSE_CORE",
          startDate: startDate.toISOString(),
          scheduledAt: new Date().toISOString(),
          fromStripe: {
            customerId: "cus_1",
            subscriptionId: "sub_1",
            productId: "prod_1",
          },
        },
      },
    } as ReturnType<typeof useQueryOrganization>);
    mockGetSubscriptionInfo.mockReturnValue({
      data: {
        cancellation: { cancelAt: cancelAt.getTime() / 1000 },
        scheduledChange: null,
        billingPeriod: null,
        hasValidPaymentMethod: true,
        billingProvider: "stripe",
      },
      isLoading: false,
    });
  };

  it("reads the end of a subscription moving to ClickHouse billing as the move, not a cancellation", () => {
    const startDate = inDays(7);
    scheduleMove({ startDate, cancelAt: startDate });

    const { result } = renderHook(() => useBillingInformation());

    expect(result.current.cancellation).toBeNull();
    expect(result.current.migration).toEqual({
      status: "scheduled",
      startDate,
    });
  });

  it("keeps a cancellation that ends the subscription before a scheduled move", () => {
    const cancelAt = inDays(2);
    scheduleMove({ startDate: inDays(7), cancelAt });

    const { result } = renderHook(() => useBillingInformation());

    expect(result.current.cancellation?.date).toEqual(cancelAt);
  });
});

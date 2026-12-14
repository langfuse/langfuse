import { render, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { BillingDiscountView } from "@/src/ee/features/billing/components/BillingDiscountView";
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

vi.mock(
  "@/src/ee/features/billing/components/BillingDiscountCodeDialogController",
  () => ({
    BillingDiscountCodeDialogController: () => null,
  }),
);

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

describe("cloudBilling.getSubscriptionInfo RBAC gating", () => {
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

  it("disables getSubscriptionInfo in useBillingInformation without langfuseCloudBilling:CRUD access", () => {
    vi.mocked(useHasOrganizationAccess).mockReturnValue(false);

    renderHook(() => useBillingInformation());

    expect(useHasOrganizationAccess).toHaveBeenCalledWith({
      organizationId: "org-1",
      scope: "langfuseCloudBilling:CRUD",
    });
    expect(mockGetSubscriptionInfo).toHaveBeenCalledWith(
      { orgId: "org-1" },
      expect.objectContaining({ enabled: false }),
    );
  });

  it("enables getSubscriptionInfo in useBillingInformation with langfuseCloudBilling:CRUD access", () => {
    vi.mocked(useHasOrganizationAccess).mockReturnValue(true);

    renderHook(() => useBillingInformation());

    expect(mockGetSubscriptionInfo).toHaveBeenCalledWith(
      { orgId: "org-1" },
      expect.objectContaining({ enabled: true }),
    );
  });

  it("gates getSubscriptionInfo in BillingDiscountView on langfuseCloudBilling:CRUD access", () => {
    vi.mocked(useHasOrganizationAccess).mockReturnValue(false);

    const { rerender } = render(
      <BillingDiscountView orgId="org-1" hasStripeCustomer={true} />,
    );

    expect(useHasOrganizationAccess).toHaveBeenCalledWith({
      organizationId: "org-1",
      scope: "langfuseCloudBilling:CRUD",
    });
    expect(mockGetSubscriptionInfo).toHaveBeenLastCalledWith(
      { orgId: "org-1" },
      expect.objectContaining({ enabled: false }),
    );

    vi.mocked(useHasOrganizationAccess).mockReturnValue(true);
    rerender(<BillingDiscountView orgId="org-1" hasStripeCustomer={true} />);

    expect(mockGetSubscriptionInfo).toHaveBeenLastCalledWith(
      { orgId: "org-1" },
      expect.objectContaining({ enabled: true }),
    );
  });
});

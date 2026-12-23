import { act, fireEvent, render, screen } from "@testing-library/react";
import { type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LayerProvider } from "@/src/context/LayerContext/LayerContext";
import { AuditLogExportSettingsPage } from "./AuditLogExportSettingsPage";

type MutationOptions = {
  onMutate?: () => void;
  onSuccess?: (data: unknown) => unknown;
  onError?: (error: unknown) => void;
};

// Each mutation settles with the outcome a test sets for it.
const h = vi.hoisted(() => {
  const outcomes: Record<string, { data?: unknown; error?: Error }> = {};
  return {
    outcomes,
    reportTrpcErrorWithoutToast: vi.fn(),
    mutation: (name: string) => ({
      useMutation: (options: MutationOptions) => ({
        isPending: false,
        mutate: () => {
          const outcome = outcomes[name] ?? {};
          options.onMutate?.();
          if (outcome.error) options.onError?.(outcome.error);
          else options.onSuccess?.(outcome.data);
        },
      }),
    }),
  };
});

vi.mock("@/src/utils/api", () => ({
  api: {
    useUtils: () => ({
      auditLogExport: {
        invalidate: vi.fn(),
        getExternalId: { reset: vi.fn() },
      },
    }),
    auditLogExport: {
      get: {
        useQuery: () => ({
          data: {
            config: { enabled: true, hasExternalId: false },
            crossAccountRoleArn: null,
            roleAuthRequiresUpgrade: false,
          },
        }),
      },
      getExternalId: {
        useQuery: () => ({ data: undefined, isFetching: false }),
      },
      update: h.mutation("update"),
      delete: h.mutation("delete"),
      runNow: h.mutation("runNow"),
      validate: h.mutation("validate"),
    },
  },
  reportTrpcErrorWithoutToast: h.reportTrpcErrorWithoutToast,
  getTrpcErrorCode: () => undefined,
}));

vi.mock("@/src/features/rbac/utils/checkOrganizationAccess", () => ({
  useHasOrganizationAccess: () => true,
}));
vi.mock("@/src/features/entitlements/hooks", () => ({
  useHasEntitlement: () => true,
}));
vi.mock("@/src/features/posthog-analytics/usePostHogClientCapture", () => ({
  usePostHogClientCapture: () => vi.fn(),
}));
vi.mock(
  "@/src/features/blobstorage-integration/useBlobStorageIntegration",
  () => ({ getBlobStorageStatus: () => "idle" }),
);
vi.mock(
  "@/src/features/blobstorage-integration/components/BlobStorageStatusSection",
  () => ({ BlobStorageStatusSection: () => null }),
);
vi.mock("@/src/components/layouts/header", () => ({
  default: () => null,
}));
// The form's fields are covered elsewhere; this test needs only its actions.
vi.mock(
  "@/src/ee/features/audit-log-export/components/AuditLogExportForm",
  () => ({
    AuditLogExportForm: ({
      children,
    }: {
      children: (state: { isDirty: boolean }) => ReactNode;
    }) => <div>{children({ isDirty: false })}</div>,
  }),
);

const renderPage = () =>
  render(<AuditLogExportSettingsPage orgId="org_1" showAuditLogsLink />, {
    wrapper: LayerProvider,
  });

describe("AuditLogExportSettingsPage action feedback", () => {
  beforeEach(() => {
    for (const name of Object.keys(h.outcomes)) delete h.outcomes[name];
    h.reportTrpcErrorWithoutToast.mockClear();
    vi.spyOn(window, "confirm").mockReturnValue(true);
  });

  it("shows a validation's test file inline", () => {
    h.outcomes.validate = {
      data: { success: true, testFileName: "test/langfuse-validation-1.txt" },
    };
    renderPage();

    act(() =>
      fireEvent.click(screen.getByRole("button", { name: "Validate" })),
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      "Validation succeeded. Uploaded the test file test/langfuse-validation-1.txt.",
    );
  });

  it("shows a failed action inline and clears it on the next action", () => {
    const error = new Error("The export queue is unavailable");
    h.outcomes.runNow = { error };
    h.outcomes.validate = {
      data: { success: true, testFileName: "test/langfuse-validation-2.txt" },
    };
    renderPage();

    act(() => fireEvent.click(screen.getByRole("button", { name: "Run now" })));

    expect(screen.getByRole("alert")).toHaveTextContent(
      "The export queue is unavailable",
    );
    expect(h.reportTrpcErrorWithoutToast).toHaveBeenCalledWith(
      error,
      "audit_log_export",
    );

    act(() =>
      fireEvent.click(screen.getByRole("button", { name: "Validate" })),
    );

    expect(screen.getByRole("alert")).toBeEmptyDOMElement();
    expect(screen.getByRole("status")).toHaveTextContent(
      "test/langfuse-validation-2.txt",
    );
  });
});

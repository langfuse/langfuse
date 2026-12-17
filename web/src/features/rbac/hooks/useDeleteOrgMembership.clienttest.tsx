import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TRPCClientError } from "@trpc/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as ApiModule from "@/src/utils/api";

const { mockMutateAsync, mockReportTrpcError } = vi.hoisted(() => ({
  mockMutateAsync: vi.fn(),
  mockReportTrpcError: vi.fn(),
}));

vi.mock("next-auth/react", () => ({
  useSession: () => ({
    data: { user: { id: "user-admin" } },
    update: vi.fn(),
  }),
}));

vi.mock("@/src/utils/api", async () => {
  const actual = await vi.importActual<typeof ApiModule>("@/src/utils/api");
  return {
    ...actual,
    api: {
      members: {
        deleteMembership: {
          useMutation: (opts?: { onError?: (err: unknown) => void }) => ({
            mutateAsync: async (input: unknown) => {
              try {
                return await mockMutateAsync(input);
              } catch (err) {
                opts?.onError?.(err);
                throw err;
              }
            },
            reset: vi.fn(),
            isPending: false,
          }),
        },
      },
      useUtils: () => ({
        members: { invalidate: vi.fn() },
      }),
    },
    reportTrpcError: mockReportTrpcError,
    reportNonTrpcError: vi.fn(),
  };
});

import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { LayerProvider } from "@/src/context/LayerContext/LayerContext";
import { RemoveMemberDialog } from "@/src/features/rbac/components/MembersSettingsTable/RemoveMemberDialog";
import { useDeleteOrgMembership } from "./useDeleteOrgMembership";

function Harness() {
  const { deleteMembership, isPending, error, handleDialogDismiss } =
    useDeleteOrgMembership({ orgId: "org-1" });

  return (
    <LayerProvider>
      <DialogController
        onBeforeClose={() => !isPending}
        onDismiss={handleDialogDismiss}
        renderDialog={({ closeDialog }) => (
          <RemoveMemberDialog
            memberLabel="Demo User"
            isCurrentUser={false}
            isPending={isPending}
            error={error}
            onConfirm={() => {
              deleteMembership({
                orgMembershipId: "membership-owner",
                isCurrentUser: false,
                onSuccess: closeDialog,
              });
            }}
          />
        )}
      >
        {({ openDialog }) => (
          <button type="button" onClick={() => openDialog()}>
            Open remove dialog
          </button>
        )}
      </DialogController>
    </LayerProvider>
  );
}

describe("useDeleteOrgMembership with RemoveMemberDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("keeps the confirmation dialog open and shows plain-language error inline without toasting on 403", async () => {
    const forbiddenError = new TRPCClientError(
      "Forbidden, user does not have access to this resource or action",
      {
        result: {
          error: {
            code: -32003,
            message:
              "Forbidden, user does not have access to this resource or action",
            data: { code: "FORBIDDEN", httpStatus: 403 },
          },
        },
      },
    );
    mockMutateAsync.mockRejectedValueOnce(forbiddenError);

    render(<Harness />);

    fireEvent.click(screen.getByRole("button", { name: "Open remove dialog" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove member" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "You don't have permission to remove this member.",
      );
    });

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(mockReportTrpcError).toHaveBeenCalledWith(
      forbiddenError,
      "members",
      { showToast: false },
    );
  });
});

import { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TRPCClientError } from "@trpc/client";
import { type Prompt, type Role } from "@langfuse/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as ApiModule from "@/src/utils/api";

const {
  mockMutateAsync,
  mockReportTrpcError,
  mockSession,
  mockProtectedLabels,
  mockAllLabels,
} = vi.hoisted(() => ({
  mockMutateAsync: vi.fn(),
  mockReportTrpcError: vi.fn(),
  mockSession: { data: null as unknown },
  mockProtectedLabels: { data: [] as string[], isLoading: false },
  mockAllLabels: { data: [] as string[] },
}));

vi.mock("next-auth/react", () => ({
  useSession: () => mockSession,
}));

vi.mock("@/src/hooks/useProjectIdFromURL", () => ({
  default: () => "project-1",
}));

vi.mock("@/src/features/posthog-analytics/usePostHogClientCapture", () => ({
  usePostHogClientCapture: () => vi.fn(),
}));

vi.mock("@/src/utils/api", async () => {
  const actual = await vi.importActual<typeof ApiModule>("@/src/utils/api");
  return {
    ...actual,
    api: {
      prompts: {
        allLabels: {
          useQuery: () => mockAllLabels,
        },
        getProtectedLabels: {
          useQuery: () => mockProtectedLabels,
        },
        setLabels: {
          useMutation: (opts?: { onError?: (err: unknown) => void }) => ({
            mutateAsync: async (input: unknown) => {
              try {
                return await mockMutateAsync(input);
              } catch (err) {
                opts?.onError?.(err);
                throw err;
              }
            },
            isPending: false,
          }),
        },
      },
      useUtils: () => ({
        prompts: { invalidate: vi.fn() },
      }),
    },
    reportTrpcError: mockReportTrpcError,
    reportNonTrpcError: vi.fn(),
  };
});

import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { LayerProvider } from "@/src/context/LayerContext/LayerContext";

import { SetPromptVersionLabels } from "./index";

const basePrompt: Prompt = {
  id: "prompt-1",
  projectId: "project-1",
  name: "summary-prompt",
  version: 1,
  type: "text",
  prompt: "Hello",
  config: {},
  labels: ["latest", "production"],
  tags: [],
  commitMessage: null,
  createdBy: "user-1",
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  updatedAt: new Date("2026-01-01T00:00:00.000Z"),
  isActive: null,
};

function Harness({
  role,
  initialOpen = false,
}: {
  role: Role;
  initialOpen?: boolean;
}) {
  mockSession.data = createSession({
    organizations: [{ id: "org-1", role, projects: [{ id: "project-1" }] }],
  });
  const [isOpen, setIsOpen] = useState(initialOpen);

  return (
    <LayerProvider>
      <SetPromptVersionLabels
        promptLabels={basePrompt.labels}
        prompt={basePrompt}
        isOpen={isOpen}
        setIsOpen={setIsOpen}
      />
    </LayerProvider>
  );
}

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

describe("SetPromptVersionLabels", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("ResizeObserver", ResizeObserverStub);
    Element.prototype.scrollIntoView = vi.fn();
    mockAllLabels.data = ["staging", "release"];
    mockProtectedLabels.data = ["production", "release"];
    mockProtectedLabels.isLoading = false;
  });

  it("disables Add label with a tooltip reason when the user lacks prompts:CUD", () => {
    render(<Harness role="VIEWER" />);

    const addButton = screen.getByRole("button", { name: "Add label" });
    expect(addButton).toBeDisabled();
    fireEvent.click(addButton);
    expect(screen.queryByText("Prompt labels")).not.toBeInTheDocument();
  });

  it("disables protected labels for MEMBER and excludes them from Select all", () => {
    render(<Harness role="MEMBER" initialOpen />);

    expect(screen.getByRole("button", { name: "production" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "release" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "staging" })).toBeEnabled();

    // Only the 1 unprotected custom label ("staging") is eligible for Select all.
    expect(
      screen.getByRole("button", { name: "Select all 1" }),
    ).toBeInTheDocument();
  });

  it("keeps the popover open and renders an inline error without toasting when setLabels fails", async () => {
    const forbiddenError = new TRPCClientError(
      "You don't have permission to add/remove a protected label to/from a prompt.",
      {
        result: {
          error: {
            code: -32003,
            message:
              "You don't have permission to add/remove a protected label to/from a prompt.",
            data: { code: "FORBIDDEN", httpStatus: 403 },
          },
        },
      },
    );
    mockMutateAsync.mockRejectedValueOnce(forbiddenError);

    render(<Harness role="MEMBER" initialOpen />);

    fireEvent.click(screen.getByRole("button", { name: "staging" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "You don't have permission to add/remove a protected label to/from a prompt.",
      );
    });

    expect(screen.getByText("Prompt labels")).toBeInTheDocument();
    expect(mockReportTrpcError).toHaveBeenCalledWith(
      forbiddenError,
      "prompts",
      { showToast: false },
    );
  });
});

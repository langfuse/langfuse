import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TRPCClientError } from "@trpc/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type * as EnvCodeModule from "@/src/features/public-api/hooks/useLangfuseEnvCode";
import type * as ApiModule from "@/src/utils/api";

const { mockMutateAsync, mockReportTrpcError, mockSession, lastMutationOpts } =
  vi.hoisted(() => ({
    mockMutateAsync: vi.fn(),
    mockReportTrpcError: vi.fn(),
    mockSession: { data: null as unknown },
    lastMutationOpts: {
      current: null as { onError?: (err: unknown) => void } | null,
    },
  }));

vi.mock("next-auth/react", () => ({
  useSession: () => mockSession,
}));

vi.mock("@/src/features/public-api/hooks/useLangfuseEnvCode", async () => {
  const actual = await vi.importActual<typeof EnvCodeModule>(
    "@/src/features/public-api/hooks/useLangfuseEnvCode",
  );
  return {
    ...actual,
    useLangfuseBaseUrl: () => "http://localhost:3000",
  };
});

vi.mock("@/src/features/posthog-analytics/usePostHogClientCapture", () => ({
  usePostHogClientCapture: () => vi.fn(),
}));

vi.mock("@/src/utils/api", async () => {
  const actual = await vi.importActual<typeof ApiModule>("@/src/utils/api");
  return {
    ...actual,
    api: {
      projectApiKeys: {
        create: {
          useMutation: (opts?: { onError?: (err: unknown) => void }) => {
            lastMutationOpts.current = opts ?? null;
            return {
              mutateAsync: async (input: unknown) => {
                try {
                  return await mockMutateAsync(input);
                } catch (err) {
                  opts?.onError?.(err);
                  throw err;
                }
              },
              isPending: false,
            };
          },
        },
      },
      organizationApiKeys: {
        create: {
          useMutation: () => ({
            mutateAsync: vi.fn(),
            isPending: false,
          }),
        },
      },
      useUtils: () => ({
        projectApiKeys: { invalidate: vi.fn() },
        organizationApiKeys: { invalidate: vi.fn() },
      }),
    },
    reportTrpcError: mockReportTrpcError,
    reportNonTrpcError: vi.fn(),
  };
});

import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { LayerProvider } from "@/src/context/LayerContext/LayerContext";
import { FUTURE_EXPIRATION_ERROR } from "@/src/features/public-api/constants/apiKeyCreateErrors";

import { CreateApiKeyButton } from "./CreateApiKeyButton";

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

describe("CreateApiKeyButton", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockMutateAsync.mockReset();
    vi.stubGlobal("ResizeObserver", ResizeObserverStub);
    Element.prototype.scrollIntoView = vi.fn();
    mockSession.data = createSession({
      organizations: [
        { id: "org-1", role: "OWNER", projects: [{ id: "project-1" }] },
      ],
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("computes relative expiration at submit time rather than when the dialog opened", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const openTime = new Date("2026-06-01T10:00:00.000Z");
    vi.setSystemTime(openTime);

    mockMutateAsync.mockResolvedValueOnce({ secretKey: "sk-lf-test" });

    render(
      <LayerProvider>
        <CreateApiKeyButton entityId="project-1" scope="project" />
      </LayerProvider>,
    );

    fireEvent.click(
      screen.getByRole("button", { name: /create new api keys/i }),
    );
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "My key" },
    });

    const expiryTrigger = screen.getByRole("combobox", { name: "Expiration" });
    fireEvent.click(expiryTrigger);
    const thirtyDaysOption = await screen.findByText("30 days");
    fireEvent.click(thirtyDaysOption);

    // Leave the dialog open for 2 hours before submitting.
    const submitTime = new Date("2026-06-01T12:00:00.000Z");
    vi.setSystemTime(submitTime);

    fireEvent.click(screen.getByRole("button", { name: "Create API key" }));

    expect(mockMutateAsync).toHaveBeenCalledTimes(1);
    const submittedInput = mockMutateAsync.mock.calls[0]?.[0] as {
      expiresAt: Date;
    };
    const expectedExpiresAt = new Date(
      submitTime.getTime() + 30 * 24 * 60 * 60 * 1000,
    );
    expect(submittedInput.expiresAt.toISOString()).toBe(
      expectedExpiresAt.toISOString(),
    );
  });

  it("shows an inline expiration error and skips the mutation when a custom date is no longer in the future", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-06-10T10:00:00.000Z"));

    render(
      <LayerProvider>
        <CreateApiKeyButton entityId="project-1" scope="project" />
      </LayerProvider>,
    );

    fireEvent.click(
      screen.getByRole("button", { name: /create new api keys/i }),
    );
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "My key" },
    });

    const expiryTrigger = screen.getByRole("combobox", { name: "Expiration" });
    fireEvent.click(expiryTrigger);
    fireEvent.click(await screen.findByText("Custom date…"));

    fireEvent.change(screen.getByLabelText("Custom expiration date"), {
      target: { value: "2026-06-09" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Create API key" }));

    expect(screen.getByText(FUTURE_EXPIRATION_ERROR)).toBeInTheDocument();
    expect(mockMutateAsync).not.toHaveBeenCalled();
  });

  it("shows server expiration errors inline under Expiration and suppresses the toast", async () => {
    const serverError = new TRPCClientError(
      JSON.stringify([
        {
          path: ["expiresAt"],
          message: "Expiration date must be in the future",
        },
      ]),
      {
        result: {
          error: {
            code: -32600,
            message: "Bad Request",
            data: { code: "BAD_REQUEST", httpStatus: 400 },
          },
        },
      },
    );
    mockMutateAsync.mockRejectedValueOnce(serverError);

    render(
      <LayerProvider>
        <CreateApiKeyButton entityId="project-1" scope="project" />
      </LayerProvider>,
    );

    fireEvent.click(
      screen.getByRole("button", { name: /create new api keys/i }),
    );
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "My key" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create API key" }));

    await waitFor(() => {
      expect(screen.getByText(FUTURE_EXPIRATION_ERROR)).toBeInTheDocument();
    });

    // Dialog remains open with user's input intact and no toast triggered.
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toHaveValue("My key");
    expect(mockReportTrpcError).toHaveBeenCalledWith(serverError, "api-keys", {
      showToast: false,
    });
  });
});

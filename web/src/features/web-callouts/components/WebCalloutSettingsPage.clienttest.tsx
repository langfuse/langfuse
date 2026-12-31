import {
  QueryClient,
  QueryClientProvider,
  type UseMutationOptions,
} from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TRPCClientError } from "@trpc/client";
import { vi } from "vitest";
import { LayerProvider } from "@/src/context/LayerContext/LayerContext";
import { WebCalloutSettingsPage } from "./WebCalloutSettingsPage";

const mocks = vi.hoisted(() => ({
  upsert: vi.fn(),
  showErrorToast: vi.fn(),
  reportTrpcErrorWithoutToast: vi.fn(),
}));

vi.mock("@/src/features/rbac/utils/checkProjectAccess", () => ({
  useHasProjectAccess: () => true,
}));
vi.mock("@/src/features/notifications/showErrorToast", () => ({
  showErrorToast: mocks.showErrorToast,
}));
vi.mock("@/src/features/notifications/showSuccessToast", () => ({
  showSuccessToast: vi.fn(),
}));
vi.mock("@/src/utils/api", async () => {
  const { useMutation } = await import("@tanstack/react-query");
  return {
    api: {
      webCallouts: {
        upsert: {
          useMutation: (options: UseMutationOptions) =>
            useMutation({ ...options, mutationFn: mocks.upsert }),
        },
      },
      useUtils: () => ({
        webCallouts: { invalidate: vi.fn() },
      }),
    },
    getTrpcErrorCode: (error: unknown) =>
      error instanceof TRPCClientError ? error.data?.code : undefined,
    isNetworkConnectivityError: () => false,
    reportNonTrpcError: vi.fn(),
    reportTrpcErrorWithoutToast: mocks.reportTrpcErrorWithoutToast,
  };
});
vi.mock("./WebCalloutSettingsTable/ConnectedWebCalloutSettingsTable", () => ({
  ConnectedWebCalloutSettingsTable: ({
    onCreate,
  }: {
    onCreate: () => void;
  }) => (
    <button type="button" onClick={onCreate}>
      Add endpoint
    </button>
  ),
}));

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <LayerProvider>
        <WebCalloutSettingsPage projectId="project-1" />
      </LayerProvider>
    </QueryClientProvider>,
  );
}

describe("WebCalloutSettingsPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  });

  it("keeps the dialog open with entered values and renders inline error without a toast on save failure", async () => {
    mocks.upsert.mockRejectedValueOnce(
      new TRPCClientError(
        "Invalid web callout URL: Blocked IP address detected",
        {
          result: {
            error: {
              code: -32600,
              message: "Invalid web callout URL: Blocked IP address detected",
              data: {
                code: "BAD_REQUEST",
                httpStatus: 400,
                path: "webCallouts.upsert",
              },
            },
          },
        },
      ),
    );

    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Add endpoint" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toBeInTheDocument();

    const nameInput = screen.getByLabelText("Name");
    const urlInput = screen.getByLabelText("Endpoint URL");
    const toastMessageInput = screen.getByLabelText("Toast message");

    fireEvent.change(nameInput, { target: { value: "Test callout" } });
    fireEvent.change(urlInput, {
      target: { value: "http://10.0.0.1/callout" },
    });
    fireEvent.change(toastMessageInput, { target: { value: "Saved!" } });

    fireEvent.click(screen.getByRole("button", { name: "Save endpoint" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "Invalid web callout URL: Blocked IP address detected",
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(nameInput).toHaveValue("Test callout");
    expect(urlInput).toHaveValue("http://10.0.0.1/callout");
    expect(toastMessageInput).toHaveValue("Saved!");
    expect(mocks.showErrorToast).not.toHaveBeenCalled();
    expect(mocks.reportTrpcErrorWithoutToast).toHaveBeenCalledWith(
      expect.any(TRPCClientError),
      "web-callouts",
    );

    mocks.upsert.mockRejectedValueOnce(
      new TRPCClientError("Internal server error", {
        result: {
          error: {
            code: -32603,
            message: "Internal server error",
            data: {
              code: "INTERNAL_SERVER_ERROR",
              httpStatus: 500,
              path: "webCallouts.upsert",
            },
          },
        },
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Save endpoint" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Couldn't save the callout. Check the URL and try again.",
      );
    });
    expect(mocks.showErrorToast).not.toHaveBeenCalled();
  });
});

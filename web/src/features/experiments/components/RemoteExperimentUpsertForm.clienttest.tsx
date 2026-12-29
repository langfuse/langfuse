import * as DialogPrimitive from "@radix-ui/react-dialog";
import {
  QueryClient,
  QueryClientProvider,
  type UseMutationOptions,
} from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { vi } from "vitest";
import { ClipboardProvider } from "@/src/context/ClipboardContext/ClipboardProvider";
import { LayerProvider } from "@/src/context/LayerContext/LayerContext";
import { RemoteExperimentUpsertForm } from "./RemoteExperimentUpsertForm";

const mocks = vi.hoisted(() => ({
  upsert: vi.fn(),
  deleteRemote: vi.fn(),
  invalidateRemote: vi.fn(),
  showSuccessToast: vi.fn(),
}));

vi.mock("@/src/features/notifications/showSuccessToast", () => ({
  showSuccessToast: mocks.showSuccessToast,
}));
vi.mock("@/src/features/notifications/showErrorToast", () => ({
  showErrorToast: vi.fn(),
}));
vi.mock("@/src/components/editor/CodeMirrorEditor", () => ({
  CodeMirrorEditor: ({
    value,
    onChange,
  }: {
    value: string;
    onChange: (value: string) => void;
  }) => (
    <textarea
      aria-label="Default config"
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));
vi.mock("@/src/utils/api", async () => {
  const { useMutation } = await import("@tanstack/react-query");
  return {
    api: {
      datasets: {
        byId: {
          useQuery: () => ({
            isPending: false,
            isSuccess: true,
            data: { id: "dataset-1", name: "Demo dataset" },
          }),
        },
        upsertRemoteExperiment: {
          useMutation: (options: UseMutationOptions) =>
            useMutation({ ...options, mutationFn: mocks.upsert }),
        },
        deleteRemoteExperiment: {
          useMutation: (options: UseMutationOptions) =>
            useMutation({ ...options, mutationFn: mocks.deleteRemote }),
        },
      },
      useUtils: () => ({
        datasets: {
          getRemoteExperiment: {
            invalidate: mocks.invalidateRemote,
          },
        },
      }),
    },
  };
});

function renderForm(
  props: Partial<React.ComponentProps<typeof RemoteExperimentUpsertForm>> = {},
) {
  const setShowRemoteExperimentUpsertForm = vi.fn();
  const queryClient = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <ClipboardProvider>
        <LayerProvider>
          <DialogPrimitive.Root open>
            <DialogPrimitive.Content>
              <RemoteExperimentUpsertForm
                projectId="project-1"
                datasetId="dataset-1"
                setShowRemoteExperimentUpsertForm={
                  setShowRemoteExperimentUpsertForm
                }
                {...props}
              />
            </DialogPrimitive.Content>
          </DialogPrimitive.Root>
        </LayerProvider>
      </ClipboardProvider>
    </QueryClientProvider>,
  );
  return { setShowRemoteExperimentUpsertForm };
}

describe("RemoteExperimentUpsertForm", () => {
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

  it("omits the Setup successfully toast and keeps the one-time signing secret dialog on first setup", async () => {
    mocks.upsert.mockResolvedValueOnce({
      unencryptedSecretKey: "lf_whsec_test_123",
    });

    const { setShowRemoteExperimentUpsertForm } = renderForm();

    fireEvent.change(screen.getByLabelText("URL"), {
      target: { value: "https://example.com/webhook" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Set up" }));

    expect(
      await screen.findByText("Save your signing secret"),
    ).toBeInTheDocument();
    expect(screen.getByText("lf_whsec_test_123")).toBeInTheDocument();
    expect(mocks.showSuccessToast).not.toHaveBeenCalled();
    expect(mocks.invalidateRemote).toHaveBeenCalledWith({
      projectId: "project-1",
      datasetId: "dataset-1",
    });
    expect(setShowRemoteExperimentUpsertForm).not.toHaveBeenCalled();
  });

  it("closes without a toast when updating an existing remote experiment trigger", async () => {
    mocks.upsert.mockResolvedValueOnce({});

    const { setShowRemoteExperimentUpsertForm } = renderForm({
      existingRemoteExperiment: {
        url: "https://example.com/webhook",
        payload: {},
        enabled: true,
      },
    });

    const urlInput = screen.getByDisplayValue("https://example.com/webhook");
    fireEvent.change(urlInput, {
      target: { value: "https://example.com/webhook-2" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Update" }));

    await waitFor(() => {
      expect(setShowRemoteExperimentUpsertForm).toHaveBeenCalledWith(false);
    });
    expect(mocks.showSuccessToast).not.toHaveBeenCalled();
    expect(mocks.invalidateRemote).toHaveBeenCalledWith({
      projectId: "project-1",
      datasetId: "dataset-1",
    });
  });
});

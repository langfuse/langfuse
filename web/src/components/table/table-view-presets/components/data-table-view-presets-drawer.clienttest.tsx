import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { TableViewPresetTableName } from "@langfuse/shared";

import { TableViewPresetsDrawerContent } from "./data-table-view-presets-drawer";

const mocks = vi.hoisted(() => ({
  copyTextToClipboard: vi.fn(),
  generatePermalinkMutateAsync: vi.fn(),
  setAsDefaultMutate: vi.fn(),
  clearDefaultMutate: vi.fn(),
  setDefaultOnError: undefined as ((error: Error) => void) | undefined,
  reportTrpcErrorWithoutToast: vi.fn(),
  reportNonTrpcError: vi.fn(),
}));

vi.mock("@/src/utils/clipboard", () => ({
  copyTextToClipboard: mocks.copyTextToClipboard,
}));

vi.mock("@/src/features/posthog-analytics/usePostHogClientCapture", () => ({
  usePostHogClientCapture: () => vi.fn(),
}));

vi.mock("@/src/features/rbac/utils/checkProjectAccess", () => ({
  useHasProjectAccess: () => true,
}));

vi.mock("@/src/components/ui/drawer", () => ({
  Drawer: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DrawerTrigger: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  DrawerContent: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  DrawerHeader: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  DrawerTitle: ({ children }: { children: ReactNode }) => <h2>{children}</h2>,
  DrawerClose: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

vi.mock("@/src/components/design-system/Tooltip/Tooltip", () => ({
  Tooltip: ({
    children,
  }: {
    label: string;
    children: (args: {
      getTriggerProps: <T extends Record<string, unknown>>(props?: T) => T;
    }) => ReactNode;
  }) => children({ getTriggerProps: (props) => (props ?? {}) as never }),
}));

vi.mock("@/src/components/table/table-view-presets/hooks/useViewData", () => ({
  useViewData: () => ({
    TableViewPresetsList: [
      {
        id: "view-1",
        name: "Errors only",
        filters: [],
        columnOrder: [],
        columnVisibility: {},
        orderBy: null,
        searchQuery: "",
        isSystem: false,
        category: null,
        createdByUser: null,
      },
    ],
  }),
}));

vi.mock("@/src/utils/api", () => ({
  getTrpcErrorCode: () => undefined,
  reportTrpcErrorWithoutToast: mocks.reportTrpcErrorWithoutToast,
  reportNonTrpcError: mocks.reportNonTrpcError,
  api: {
    useUtils: () => ({
      TableViewPresets: {
        getByTableName: { invalidate: vi.fn() },
        getById: { invalidate: vi.fn() },
        getDefault: { invalidate: vi.fn() },
        getDefaultAssignments: { invalidate: vi.fn() },
      },
    }),
    TableViewPresets: {
      getDefaultAssignments: {
        useQuery: () => ({
          data: { userDefaultViewId: null, projectDefaultViewId: null },
        }),
      },
      create: {
        useMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
      },
      update: {
        useMutation: () => ({ mutate: vi.fn(), isPending: false }),
      },
      updateName: {
        useMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
      },
      delete: {
        useMutation: () => ({
          mutateAsync: vi.fn(),
          isPending: false,
          error: null,
          reset: vi.fn(),
        }),
      },
      generatePermalink: {
        useMutation: () => ({
          mutateAsync: mocks.generatePermalinkMutateAsync,
          isPending: false,
        }),
      },
      setAsDefault: {
        useMutation: (options?: { onError?: (error: Error) => void }) => {
          mocks.setDefaultOnError = options?.onError;
          return { mutate: mocks.setAsDefaultMutate, isPending: false };
        },
      },
      clearDefault: {
        useMutation: () => ({
          mutate: mocks.clearDefaultMutate,
          isPending: false,
        }),
      },
    },
  },
}));

describe("TableViewPresetsDrawerContent", () => {
  beforeAll(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    Element.prototype.scrollIntoView = vi.fn();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.copyTextToClipboard.mockResolvedValue(undefined);
    mocks.generatePermalinkMutateAsync.mockResolvedValue(
      "https://langfuse.test/project/p1/traces?viewId=view-1",
    );
  });

  const renderDrawer = () =>
    render(
      <TableViewPresetsDrawerContent
        viewConfig={{
          tableName: TableViewPresetTableName.Traces,
          projectId: "p1",
          controllers: {
            selectedViewId: null,
            appliedViewId: null,
            handleSetViewId: vi.fn(),
            applyViewState: vi.fn(),
          },
        }}
        currentState={{
          orderBy: null,
          filters: [],
          columnOrder: [],
          columnVisibility: {},
          searchQuery: "",
        }}
      />,
    );

  it("shows an in-place copied state on the permalink button without toasting", async () => {
    renderDrawer();

    const copyButton = screen.getByRole("button", { name: "Copy permalink" });
    fireEvent.click(copyButton);

    await waitFor(() => {
      expect(mocks.generatePermalinkMutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({ viewId: "view-1", projectId: "p1" }),
      );
      expect(mocks.copyTextToClipboard).toHaveBeenCalledWith(
        "https://langfuse.test/project/p1/traces?viewId=view-1",
      );
      expect(
        screen.getByRole("button", { name: "Permalink copied" }),
      ).toBeInTheDocument();
    });
  });

  it("shows an inline error in the drawer when copying the permalink fails", async () => {
    mocks.copyTextToClipboard.mockRejectedValueOnce(
      new Error("Permission denied"),
    );
    renderDrawer();

    fireEvent.click(screen.getByRole("button", { name: "Copy permalink" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Couldn't copy permalink to clipboard",
      );
    });
  });
});

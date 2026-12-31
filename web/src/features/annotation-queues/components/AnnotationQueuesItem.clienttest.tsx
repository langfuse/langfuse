import {
  act,
  fireEvent,
  render as renderWithTestingLibrary,
  screen,
  waitFor,
} from "@testing-library/react";
import { StrictMode, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { vi } from "vitest";
import { TRPCClientError } from "@trpc/client";
import { DetailPageListsProvider } from "@/src/features/navigate-detail-pages/DetailPageListsProvider";
import { AnnotationQueuesItem } from "./AnnotationQueuesItem";

function render(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const rendered = renderWithTestingLibrary(ui, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>
        <DetailPageListsProvider>{children}</DetailPageListsProvider>
      </QueryClientProvider>
    ),
  });
  return { ...rendered, queryClient: client };
}

const {
  router,
  fetchById,
  fetchNext,
  fetchNextMutationOptions,
  complete,
  refreshItems,
  refreshQueue,
  reportNonTrpcError,
  shouldRetryResourceQuery,
  queueFields,
  items,
} = vi.hoisted(() => ({
  router: {
    isReady: true,
    pathname: "/project/[projectId]/annotation-queues/[queueId]/items/[itemId]",
    query: {} as Record<string, string>,
    push: vi.fn(),
    replace: vi.fn(),
  },
  fetchById: vi.fn(),
  fetchNext: vi.fn(),
  fetchNextMutationOptions: [] as Array<{ onError?: unknown } | undefined>,
  complete: vi.fn(),
  refreshItems: vi.fn(),
  refreshQueue: vi.fn(),
  reportNonTrpcError: vi.fn(),
  shouldRetryResourceQuery: vi.fn(),
  queueFields: { configs: [] as { id: string; name: string }[] },
  items: new Map<string, Record<string, unknown>>(),
}));

vi.mock("next/router", () => ({ useRouter: () => router }));
vi.mock("next-auth/react", () => ({
  useSession: () => ({ status: "authenticated" }),
}));
vi.mock("@/src/features/rbac/utils/checkProjectAccess", () => ({
  useHasProjectAccess: () => true,
}));
vi.mock("@/src/features/events/hooks/useReadPath", () => ({
  useReadPath: () => ({ isV4: true }),
}));
vi.mock("@/src/components/layouts/Page", () => ({
  default: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/src/features/scores/lib/keyboardShortcuts", () => ({
  hasModifier: () => false,
  isCompleteShortcut: () => false,
  isInteractiveTarget: () => false,
  isOpenDialogPresent: () => false,
  isTypingTarget: () => false,
}));
vi.mock("@/src/utils/api", async () => {
  const { useQuery } = await import("@tanstack/react-query");
  return {
    getTrpcErrorCode: (error: unknown) =>
      error &&
      typeof error === "object" &&
      "data" in error &&
      typeof (error as { data?: { code?: unknown } }).data?.code === "string"
        ? (error as { data: { code: string } }).data.code
        : undefined,
    reportNonTrpcError,
    shouldRetryResourceQuery,
    api: {
      useUtils: () => ({
        annotationQueueItems: {
          invalidate: refreshItems,
          byId: {
            fetch: (
              input: { projectId: string; itemId: string },
              opts?: unknown,
            ) => fetchById(input, opts),
            setData: (
              { itemId }: { itemId: string },
              item: Record<string, unknown>,
            ) => items.set(itemId, item),
          },
        },
      }),
      annotationQueues: {
        byId: {
          useQuery: (
            input: { projectId: string; queueId: string },
            options: {
              enabled?: boolean;
              refetchOnMount?: boolean | "always";
              refetchOnWindowFocus?: boolean;
              refetchOnReconnect?: boolean;
            },
          ) =>
            useQuery({
              queryKey: ["annotation-queues", input.projectId, input.queueId],
              queryFn: () => refreshQueue(input),
              initialData: {
                name: "Review queue",
                scoreConfigs: [...queueFields.configs],
              },
              ...options,
            }),
        },
        fetchAndLockNext: {
          useMutation: (options?: { onError?: unknown }) => {
            fetchNextMutationOptions.push(options);
            return {
              mutateAsync: (input: unknown) => fetchNext(input, options),
              isPending: false,
            };
          },
        },
      },
      annotationQueueItems: {
        byId: {
          useQuery: ({ itemId }: { itemId: string }) => ({
            data: items.get(itemId),
            isPending: false,
          }),
        },
        unseenPendingItemCountByQueueId: {
          useQuery: ({ seenItemIds }: { seenItemIds: string[] }) => ({
            data: Math.max(2 - seenItemIds.length, 0),
            isPending: false,
          }),
        },
        complete: {
          useMutation: () => ({ mutateAsync: complete, isPending: false }),
        },
      },
    },
  };
});
vi.mock("./shared/hooks/useAnnotationObjectData", () => ({
  useAnnotationObjectData: (item: { objectId: string } | null) => ({
    data: item ? { id: item.objectId } : undefined,
    isLoading: false,
  }),
}));
vi.mock("@/src/features/traces/components/Trace", () => ({
  Trace: () => <p>Trace loaded</p>,
}));
vi.mock("./shared/AnnotationDrawerSection", () => ({
  AnnotationDrawerSection: ({
    item,
    configs,
  }: {
    item: { objectId: string };
    configs: { name: string }[];
  }) => (
    <>
      <p>{item.objectId}</p>
      <output aria-label="Queue fields">
        {configs.map((config) => config.name).join(", ")}
      </output>
      <input aria-label="Comment draft" />
    </>
  ),
}));
vi.mock("./shared/AnnotationProcessingLayout", () => ({
  AnnotationProcessingLayout: ({
    leftPanel,
    rightPanel,
  }: {
    leftPanel: ReactNode;
    rightPanel: ReactNode;
  }) => (
    <>
      {leftPanel}
      {rightPanel}
    </>
  ),
}));
vi.mock("./processors/SessionAnnotationProcessor", () => ({
  SessionAnnotationProcessor: () => null,
}));
beforeEach(() => {
  vi.clearAllMocks();
  router.push.mockReset();
  router.replace.mockReset();
  fetchById.mockReset();
  fetchNext.mockReset();
  fetchNextMutationOptions.length = 0;
  complete.mockReset();
  refreshItems.mockReset();
  refreshQueue.mockReset();
  reportNonTrpcError.mockReset();
  queueFields.configs = [];
  refreshQueue.mockImplementation(() =>
    Promise.resolve({
      name: "Review queue",
      scoreConfigs: [...queueFields.configs],
    }),
  );
  items.clear();
  for (const queueId of ["first", "second"]) {
    items.set(`${queueId}-item`, {
      id: `${queueId}-item`,
      queueId,
      projectId: "project",
      objectId: `${queueId}-observation`,
      objectType: "OBSERVATION",
      parentTraceId: `${queueId}-trace`,
      status: "PENDING",
      lockedByUser: { name: "Reviewer" },
    });
  }
  fetchById.mockImplementation(({ itemId }: { itemId: string }) =>
    Promise.resolve(items.get(itemId) ?? null),
  );
  router.query = {};
  router.isReady = true;
  router.push.mockImplementation(
    ({
      pathname,
      query,
    }: {
      pathname: string;
      query?: Record<string, string>;
    }) => {
      router.query = { ...query, itemId: pathname.split("/").at(-1)! };
      return Promise.resolve(true);
    },
  );
  router.replace.mockImplementation(
    ({ query }: { query: Record<string, string> }) => {
      router.query = query;
      return Promise.resolve(true);
    },
  );
  fetchNext.mockImplementation(({ queueId }: { queueId: string }) =>
    Promise.resolve(items.get(`${queueId}-item`)),
  );
  complete.mockResolvedValue(undefined);
  refreshItems.mockResolvedValue(undefined);
});

it.each(["success", "failure"])(
  "waits for cached queue mount refresh %s before editing and preserves drafts on later invalidation",
  async (result) => {
    queueFields.configs = [{ id: "cached", name: "Cached field" }];
    let resolveRefresh!: (value: unknown) => void;
    let rejectRefresh!: (error: Error) => void;
    refreshQueue.mockImplementationOnce(
      () =>
        new Promise((resolve, reject) => {
          resolveRefresh = resolve;
          rejectRefresh = reject;
        }),
    );
    const { queryClient } = render(
      <AnnotationQueuesItem projectId="project" annotationQueueId="first" />,
    );
    await waitFor(() => expect(refreshQueue).toHaveBeenCalledTimes(1));
    expect(
      screen.queryByRole("textbox", { name: "Comment draft" }),
    ).not.toBeInTheDocument();
    await act(async () => {
      if (result === "failure")
        rejectRefresh(new Error("Queue refresh unavailable"));
      else
        resolveRefresh({
          name: "Review queue",
          scoreConfigs: [{ id: "refreshed", name: "Refreshed field" }],
        });
    });
    const input = await screen.findByRole("textbox", { name: "Comment draft" });
    expect(screen.getByLabelText("Queue fields")).toHaveTextContent(
      result === "failure" ? "Cached field" : "Refreshed field",
    );
    fireEvent.change(input, { target: { value: "Unsent review" } });
    refreshQueue.mockResolvedValueOnce({
      name: "Review queue",
      scoreConfigs: [{ id: "later", name: "Later field" }],
    });
    await act(async () => {
      await queryClient.invalidateQueries({
        queryKey: ["annotation-queues", "project", "first"],
      });
    });
    expect(screen.getByRole("textbox", { name: "Comment draft" })).toBe(input);
    expect(input).toHaveValue("Unsent review");
  },
);

it.each(["refresh", "advance", "navigation"])(
  "retains completion and retries a failed %s without completing twice",
  async (phase) => {
    fetchNext.mockResolvedValueOnce(items.get("first-item"));
    if (phase === "refresh")
      refreshItems.mockRejectedValueOnce(new Error("Refresh failed"));
    else if (phase === "advance")
      fetchNext.mockRejectedValueOnce(new Error("Next item failed"));
    fetchNext.mockResolvedValueOnce({
      ...items.get("second-item"),
      queueId: "first",
    });
    render(
      <AnnotationQueuesItem projectId="project" annotationQueueId="first" />,
    );
    expect(await screen.findByText("first-observation")).toBeVisible();
    if (phase === "navigation")
      router.push.mockRejectedValueOnce(new Error("Navigation failed"));
    fireEvent.click(screen.getByRole("button", { name: /Mark Completed/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Item completed",
    );
    expect(screen.getByText("Completed", { exact: true })).toBeVisible();
    expect(
      screen.queryByRole("button", { name: /Mark Completed/ }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("second-observation")).toBeVisible();
    expect(complete).toHaveBeenCalledTimes(1);
    expect(fetchNext).toHaveBeenCalledTimes(phase === "advance" ? 3 : 2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  },
);

it("does not fail bootstrap when initial queue navigation is cancelled", async () => {
  router.push.mockResolvedValueOnce(false);
  render(
    <AnnotationQueuesItem projectId="project" annotationQueueId="first" />,
  );
  expect(await screen.findByText("first-observation")).toBeVisible();
  expect(
    screen.queryByText("Unable to load the annotation queue."),
  ).not.toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("retries skip after cancelled queue navigation without an error banner", async () => {
  const nextItem = { ...items.get("second-item"), queueId: "first" };
  fetchNext
    .mockResolvedValueOnce(items.get("first-item"))
    .mockResolvedValueOnce(nextItem);
  render(
    <AnnotationQueuesItem projectId="project" annotationQueueId="first" />,
  );
  expect(await screen.findByText("first-observation")).toBeVisible();
  router.push.mockResolvedValueOnce(false);
  fireEvent.click(screen.getByRole("button", { name: "Skip to next item" }));
  expect(await screen.findByText("first-observation")).toBeVisible();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Skip to next item" }));
  expect(await screen.findByText("second-observation")).toBeVisible();
  expect(fetchNext).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("locks only one starting item during Strict Mode replay", async () => {
  render(
    <StrictMode>
      <AnnotationQueuesItem projectId="project" annotationQueueId="first" />
    </StrictMode>,
  );
  expect(await screen.findByText("first-observation")).toBeVisible();
  expect(fetchNext).toHaveBeenCalledTimes(1);
});

it("serializes skip and completion transitions and keeps back navigation in the run", async () => {
  let resolveNext!: (value: Record<string, unknown>) => void;
  const nextItem = { ...items.get("second-item"), queueId: "first" };
  fetchNext
    .mockResolvedValueOnce(items.get("first-item"))
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveNext = resolve;
        }),
    );
  render(
    <AnnotationQueuesItem projectId="project" annotationQueueId="first" />,
  );
  expect(await screen.findByText("first-observation")).toBeVisible();
  const next = screen.getByRole("button", { name: "Skip to next item" });
  fireEvent.click(next);
  fireEvent.click(next);
  expect(fetchNext).toHaveBeenCalledTimes(2);
  resolveNext(nextItem);
  expect(await screen.findByText("second-observation")).toBeVisible();
  expect(router.query.itemId).toBe("second-item");
  fireEvent.click(screen.getByRole("button", { name: "Previous item" }));
  expect(await screen.findByText("first-observation")).toBeVisible();
  expect(router.query.itemId).toBe("first-item");
  fireEvent.click(screen.getByRole("button", { name: /Mark Completed/ }));
  expect(await screen.findByText("second-observation")).toBeVisible();
  expect(complete).toHaveBeenCalledWith({
    itemId: "first-item",
    projectId: "project",
  });
  expect(fetchNext).toHaveBeenCalledTimes(2);
});

it("starts a fresh processing run when the queue changes", async () => {
  const { rerender } = render(
    <AnnotationQueuesItem projectId="project" annotationQueueId="first" />,
  );
  expect(await screen.findByText("first-observation")).toBeVisible();
  rerender(
    <AnnotationQueuesItem projectId="project" annotationQueueId="second" />,
  );
  expect(await screen.findByText("second-observation")).toBeVisible();
  expect(router.query.observation).toBe("second-observation");
});

it("preserves the current draft during a failed next-item transition", async () => {
  let rejectNext!: (error: Error) => void;
  fetchNext
    .mockResolvedValueOnce(items.get("first-item"))
    .mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectNext = reject;
        }),
    );
  render(
    <AnnotationQueuesItem projectId="project" annotationQueueId="first" />,
  );
  expect(await screen.findByText("first-observation")).toBeVisible();
  fireEvent.change(screen.getByRole("textbox", { name: "Comment draft" }), {
    target: { value: "Unsent review" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Skip to next item" }));
  expect(screen.getByRole("textbox", { name: "Comment draft" })).toHaveValue(
    "Unsent review",
  );
  expect(
    screen.getByRole("button", { name: "Skip to next item" }),
  ).toBeDisabled();
  expect(screen.getByRole("button", { name: /Mark Completed/ })).toBeDisabled();
  await act(async () => {
    rejectNext(new Error("Queue unavailable"));
  });
  expect(screen.getByRole("textbox", { name: "Comment draft" })).toHaveValue(
    "Unsent review",
  );
  expect(
    screen.getByRole("button", { name: "Skip to next item" }),
  ).toBeEnabled();
});

it("ignores a next-item response after leaving its queue", async () => {
  let resolveNext!: (value: Record<string, unknown>) => void;
  fetchNext
    .mockResolvedValueOnce(items.get("first-item"))
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveNext = resolve;
        }),
    );
  const { rerender } = render(
    <AnnotationQueuesItem projectId="project" annotationQueueId="first" />,
  );
  expect(await screen.findByText("first-observation")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Skip to next item" }));
  rerender(
    <AnnotationQueuesItem projectId="project" annotationQueueId="second" />,
  );
  expect(await screen.findByText("second-observation")).toBeVisible();
  router.push.mockClear();
  await act(async () => {
    resolveNext({ ...items.get("first-item"), id: "late-first-item" });
  });
  expect(router.push).not.toHaveBeenCalled();
});

it("selects a direct observation item once and preserves reviewer selection on refetch", async () => {
  router.isReady = false;
  const view = () => (
    <AnnotationQueuesItem
      projectId="project"
      annotationQueueId="first"
      itemId="first-item"
    />
  );
  const { rerender } = render(view());
  await act(() => Promise.resolve());
  expect(router.push).not.toHaveBeenCalled();
  router.isReady = true;
  router.query = { itemId: "first-item", singleItem: "true" };
  rerender(view());
  await waitFor(() =>
    expect(router.query.observation).toBe("first-observation"),
  );
  router.query.observation = "reviewer-selected-sibling";
  items.set("first-item", { ...items.get("first-item") });
  rerender(view());
  expect(router.query.observation).toBe("reviewer-selected-sibling");
  delete router.query.observation;
  items.set("first-item", { ...items.get("first-item") });
  rerender(view());
  expect(router.query.observation).toBeUndefined();
});

it("shows InlineErrorState, silences the bootstrap query toast, and reports frontend load errors once", async () => {
  const loadError = new TypeError("history.replaceState failed");
  router.query = { itemId: "first-item" };
  router.replace.mockRejectedValueOnce(loadError);

  const { queryClient } = render(
    <AnnotationQueuesItem
      projectId="project"
      annotationQueueId="first"
      itemId="first-item"
    />,
  );

  expect(await screen.findByRole("status")).toHaveTextContent(
    "Couldn't load the annotation queue.",
  );
  const bootstrapQuery = queryClient
    .getQueryCache()
    .getAll()
    .find(
      (query) =>
        Array.isArray(query.queryKey) &&
        query.queryKey[0] === "annotation-queue-run",
    );
  expect(bootstrapQuery?.meta).toEqual({ silentAllErrors: true });
  expect(reportNonTrpcError).toHaveBeenCalledTimes(1);
  expect(reportNonTrpcError).toHaveBeenCalledWith(
    loadError,
    "annotation-queues",
  );

  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText("first-observation")).toBeVisible();
  expect(
    screen.queryByText("Couldn't load the annotation queue."),
  ).not.toBeInTheDocument();
  expect(reportNonTrpcError).toHaveBeenCalledTimes(1);
});

it.each([
  {
    code: "NOT_FOUND",
    httpStatus: 404,
    message: "Observation not found",
    expectedTitle: "Annotation queue item not found",
  },
  {
    code: "FORBIDDEN",
    httpStatus: 403,
    message: "User does not have access to this resource",
    expectedTitle: "Access denied",
  },
  {
    code: "UNAUTHORIZED",
    httpStatus: 401,
    message: "Not authenticated",
    expectedTitle: "Access denied",
  },
])(
  "renders ErrorPage without Retry for expected $code bootstrap errors",
  async ({ code, httpStatus, message, expectedTitle }) => {
    router.query = { itemId: "first-item" };
    fetchById.mockRejectedValueOnce(
      new TRPCClientError(message, {
        result: {
          error: {
            code: -32004,
            message,
            data: { code, httpStatus, path: "annotationQueueItems.byId" },
          },
        },
      }),
    );

    render(
      <AnnotationQueuesItem
        projectId="project"
        annotationQueueId="first"
        itemId="first-item"
      />,
    );

    expect(
      await screen.findByRole("heading", { name: expectedTitle }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Retry" }),
    ).not.toBeInTheDocument();
    expect(fetchById).toHaveBeenCalledWith(
      { projectId: "project", itemId: "first-item" },
      {
        retry: shouldRetryResourceQuery,
        meta: { silentAllErrors: true },
      },
    );
  },
);

it("uses a toast-silenced fetchAndLockNext mutation during no-item bootstrap while keeping default transition error handling", async () => {
  fetchNext
    .mockRejectedValueOnce(
      new TRPCClientError("Internal server error", {
        result: {
          error: {
            code: -32603,
            message: "Internal server error",
            data: {
              code: "INTERNAL_SERVER_ERROR",
              httpStatus: 500,
              path: "annotationQueues.fetchAndLockNext",
            },
          },
        },
      }),
    )
    .mockResolvedValueOnce(items.get("first-item"));

  render(
    <AnnotationQueuesItem projectId="project" annotationQueueId="first" />,
  );

  expect(await screen.findByRole("status")).toHaveTextContent(
    "Couldn't load the annotation queue.",
  );
  // First call used the bootstrap mutation (with custom onError silencing toast)
  expect(fetchNext.mock.calls[0]?.[1]?.onError).toEqual(expect.any(Function));
  // Transition mutation still uses default mutation error handling (no custom onError)
  expect(
    fetchNextMutationOptions.some((opts) => opts?.onError === undefined),
  ).toBe(true);

  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText("first-observation")).toBeVisible();
});

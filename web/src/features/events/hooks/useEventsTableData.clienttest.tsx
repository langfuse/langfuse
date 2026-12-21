import { act, renderHook, waitFor } from "@testing-library/react";
import {
  QueryClient,
  QueryClientProvider,
  type UseQueryOptions,
  type useQuery,
} from "@tanstack/react-query";
import { type ReactNode } from "react";
import { type TableDataScope } from "@/src/components/table/utils/tablePlaceholder";
import { useEventsTableData } from "./useEventsTableData";

vi.mock("@/src/features/notifications/showSuccessToast", () => ({
  showSuccessToast: vi.fn(),
}));

let eventsAllQueryFn: (input: unknown) => Promise<unknown> = () =>
  new Promise<never>(() => {});

vi.mock("@/src/utils/api", async () => {
  const { useQuery: useActualQuery } = await vi.importActual<{
    useQuery: typeof useQuery;
  }>("@tanstack/react-query");
  const query = (name: string) => ({
    useQuery: (
      input: unknown,
      options: Omit<UseQueryOptions, "queryKey" | "queryFn">,
    ) =>
      useActualQuery({
        queryKey: [name, input],
        queryFn: () =>
          name === "events.all"
            ? eventsAllQueryFn(input)
            : new Promise<never>(() => {}),
        ...options,
      }),
  });
  return {
    sendAsPostOption: {},
    api: {
      events: {
        all: query("events.all"),
        batchIO: query("events.batchIO"),
        countAll: query("events.countAll"),
      },
      annotationQueueItems: { createMany: { useMutation: () => ({}) } },
    },
  };
});

afterEach(() => {
  eventsAllQueryFn = () => new Promise<never>(() => {});
});

it("does not relabel cached non-root rows when the disabled fallback observes them", () => {
  const client = new QueryClient();
  const scope: TableDataScope = {
    projectId: "project-a",
    filter: [],
    timeRange: { range: "last1Day" },
  };
  client.setQueryData(
    [
      "events.all",
      {
        projectId: scope.projectId,
        filter: [],
        searchQuery: null,
        searchType: ["id", "content"],
        orderBy: null,
        page: 1,
        limit: 50,
      },
    ],
    {
      observations: [{ id: "non-root" }],
      hasMore: false,
    },
  );

  const { result, rerender, unmount } = renderHook(
    ({ tableDataScope }: { tableDataScope: TableDataScope }) =>
      useEventsTableData({
        projectId: scope.projectId,
        filterState: tableDataScope.filter,
        tableDataScope,
        paginationState: { page: 1, limit: 50 },
        orderByState: null,
        selectedRows: {},
        selectAll: false,
        setSelectedRows: () => {},
      }),
    {
      initialProps: { tableDataScope: scope },
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  expect(result.current.observations.rows).toEqual([{ id: "non-root" }]);

  const rootScope: TableDataScope = {
    ...scope,
    filter: [
      {
        column: "isRootObservation",
        type: "boolean",
        operator: "=",
        value: true,
      },
    ],
  };
  rerender({ tableDataScope: rootScope });
  // The fallback observer updates shared query metadata after the first render.
  rerender({ tableDataScope: rootScope });
  expect(result.current.observations.status).toBe("loading");
  expect(result.current.observations.rows).toBeUndefined();

  unmount();
  client.clear();
});

it("silences global error toasts on events.all, surfaces error status for 422 and 500, and recovers on refetch", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const scope: TableDataScope = {
    projectId: "project-a",
    filter: [],
    timeRange: { range: "last1Day" },
  };
  let attempt = 0;
  eventsAllQueryFn = () => {
    attempt += 1;
    if (attempt === 1) {
      return Promise.reject(
        Object.assign(new Error("Internal error"), {
          data: { httpStatus: 500 },
        }),
      );
    }
    if (attempt === 2) {
      return Promise.reject(
        Object.assign(new Error("Narrow your filters."), {
          data: { httpStatus: 422 },
        }),
      );
    }
    return Promise.resolve({
      observations: [{ id: "obs-1" }],
      hasMore: false,
    });
  };

  const { result, unmount } = renderHook(
    () =>
      useEventsTableData({
        projectId: scope.projectId,
        filterState: scope.filter,
        tableDataScope: scope,
        paginationState: { page: 1, limit: 50 },
        orderByState: null,
        selectedRows: {},
        selectAll: false,
        setSelectedRows: () => {},
      }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );

  await waitFor(() => {
    expect(result.current.observations.status).toBe("error");
  });
  expect(result.current.errorHttpStatus).toBe(500);

  const eventsQuery = client.getQueryCache().findAll({
    queryKey: ["events.all"],
  })[0];
  expect(eventsQuery?.meta).toMatchObject({ silentAllErrors: true });

  await act(async () => {
    result.current.refetch();
  });
  await waitFor(() => {
    expect(result.current.errorHttpStatus).toBe(422);
  });
  expect(result.current.observations.status).toBe("error");

  await act(async () => {
    result.current.refetch();
  });
  await waitFor(() => {
    expect(result.current.observations.status).toBe("success");
  });
  expect(result.current.observations.rows).toEqual([{ id: "obs-1" }]);

  unmount();
  client.clear();
});

it("surfaces app-root fallback failures as error state and recovers on refetch", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const rootFilter = [
    {
      column: "isRootObservation",
      type: "boolean" as const,
      operator: "=" as const,
      value: true,
    },
  ];
  const scope: TableDataScope = {
    projectId: "project-a",
    filter: rootFilter,
    timeRange: { range: "last1Day" },
  };

  let fallbackAttempts = 0;
  eventsAllQueryFn = (input) => {
    const filter = (input as { filter?: unknown[] }).filter ?? [];
    if (filter.length > 0) {
      return Promise.resolve({ observations: [], hasMore: false });
    }
    fallbackAttempts += 1;
    if (fallbackAttempts === 1) {
      return Promise.reject(
        Object.assign(new Error("Internal error"), {
          data: { httpStatus: 500 },
        }),
      );
    }
    return Promise.resolve({
      observations: [{ id: "non-root-1" }],
      hasMore: false,
    });
  };

  const { result, unmount } = renderHook(
    () =>
      useEventsTableData({
        projectId: scope.projectId,
        filterState: scope.filter,
        tableDataScope: scope,
        paginationState: { page: 1, limit: 50 },
        orderByState: null,
        selectedRows: {},
        selectAll: false,
        setSelectedRows: () => {},
        appRootFallbackEnabled: true,
      }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );

  await waitFor(() => {
    expect(result.current.observations.status).toBe("error");
  });
  expect(result.current.errorHttpStatus).toBe(500);

  await act(async () => {
    result.current.refetch();
  });
  await waitFor(() => {
    expect(result.current.observations.status).toBe("success");
  });
  expect(result.current.observations.rows).toEqual([{ id: "non-root-1" }]);

  unmount();
  client.clear();
});

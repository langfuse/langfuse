import { renderHook, waitFor } from "@testing-library/react";
import {
  QueryClient,
  QueryClientProvider,
  type UseQueryOptions,
  type useQuery,
} from "@tanstack/react-query";
import { type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { usePromptMetrics } from "@/src/features/prompts/hooks/usePromptMetrics";

let metricsQueryFn: (input: unknown) => Promise<unknown> = () =>
  new Promise<never>(() => {});

vi.mock("@/src/utils/api", async () => {
  const { useQuery: useActualQuery } = await vi.importActual<{
    useQuery: typeof useQuery;
  }>("@tanstack/react-query");

  return {
    api: {
      prompts: {
        metrics: {
          useQuery: (
            input: unknown,
            options: Omit<UseQueryOptions, "queryKey" | "queryFn">,
          ) =>
            useActualQuery({
              queryKey: ["prompts.metrics", input],
              queryFn: () => metricsQueryFn(input),
              ...options,
            }),
        },
      },
    },
  };
});

afterEach(() => {
  metricsQueryFn = () => new Promise<never>(() => {});
});

describe("usePromptMetrics", () => {
  it("silences global error toasts and enters error state when prompts.metrics fails", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    let rejectMetrics!: (error: Error) => void;
    metricsQueryFn = () =>
      new Promise((_resolve, reject) => {
        rejectMetrics = reject;
      });

    const { result, unmount } = renderHook(
      () =>
        usePromptMetrics({
          projectId: "project-1",
          promptNames: ["summary-prompt"],
          enabled: true,
        }),
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      },
    );

    expect(result.current.isLoading).toBe(true);
    expect(result.current.isError).toBe(false);

    rejectMetrics(
      Object.assign(new Error("Internal server error"), {
        data: { httpStatus: 500 },
      }),
    );

    await waitFor(() => {
      expect(result.current.isError).toBe(true);
    });
    expect(result.current.isLoading).toBe(false);

    const metricsQuery = client.getQueryCache().findAll({
      queryKey: ["prompts.metrics"],
    })[0];
    expect(metricsQuery?.meta).toMatchObject({ silentAllErrors: true });

    unmount();
    client.clear();
  });
});

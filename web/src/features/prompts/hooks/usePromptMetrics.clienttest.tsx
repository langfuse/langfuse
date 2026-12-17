import { renderHook, waitFor } from "@testing-library/react";
import {
  QueryClient,
  QueryClientProvider,
  type UseQueryOptions,
  type useQuery,
} from "@tanstack/react-query";
import { type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { getPromptObservationCountCell } from "@/src/features/prompts/fns/getPromptObservationCountCell";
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
  it("silences global error toasts and shows a fallback dash cell when metrics fail", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    let rejectMetrics!: (error: Error) => void;
    metricsQueryFn = () =>
      new Promise((_resolve, reject) => {
        rejectMetrics = reject;
      });

    const row = { type: "text" as const, fullPath: "summary-prompt" };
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

    expect(
      getPromptObservationCountCell({
        projectId: "project-1",
        row,
        numberOfObservations: undefined,
        metricsStatus: result.current.status,
      }),
    ).toEqual({ type: "loading", skeleton: "half-width" });

    rejectMetrics(
      Object.assign(new Error("Internal server error"), {
        data: { httpStatus: 500 },
      }),
    );

    await waitFor(() => {
      expect(result.current.isError).toBe(true);
    });

    const metricsQuery = client.getQueryCache().findAll({
      queryKey: ["prompts.metrics"],
    })[0];
    expect(metricsQuery?.meta).toMatchObject({ silentAllErrors: true });

    expect(
      getPromptObservationCountCell({
        projectId: "project-1",
        row,
        numberOfObservations: undefined,
        metricsStatus: result.current.status,
      }),
    ).toEqual({
      type: "text",
      value: "–",
      tooltip: "Couldn't load observation count",
    });

    expect(
      getPromptObservationCountCell({
        projectId: "project-1",
        row,
        numberOfObservations: 42,
        metricsStatus: "success",
      }),
    ).toEqual({
      type: "link",
      props: {
        path: "/project/project-1/observations?filter=promptName%3BstringOptions%3B%3Bany%20of%3Bsummary-prompt",
        value: "42",
      },
    });

    expect(
      getPromptObservationCountCell({
        projectId: "project-1",
        row: { type: "folder", fullPath: "folder-a" },
        numberOfObservations: undefined,
        metricsStatus: "error",
      }),
    ).toBeUndefined();

    unmount();
    client.clear();
  });
});

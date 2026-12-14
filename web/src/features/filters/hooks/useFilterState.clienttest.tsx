/* oxlint-disable no-promise-executor-return -- baseline before rule enablement */
import { act, renderHook } from "@testing-library/react";
import Router from "next/router";
import { expect, it, vi } from "vitest";
import type * as QueryParams from "use-query-params";
import { useQueryFilterState } from "./useFilterState";

let observedFilter = "";

vi.mock("next/router", () => {
  const router = {
    asPath: "/project/test",
    pathname: "/project/[projectId]",
    isReady: true,
    query: { projectId: "test", filter: "" },
    replace: vi.fn(),
  };
  return { default: router };
});

vi.mock("next/compat/router", () => ({ useRouter: () => Router }));

vi.mock("use-query-params", async (importOriginal) => ({
  ...(await importOriginal<typeof QueryParams>()),
  useQueryParam: (_: string, config: QueryParams.QueryParamConfig<unknown>) => [
    config.decode(observedFilter),
    vi.fn(),
  ],
}));

vi.mock("@/src/components/table/peek/contexts/PeekTableStateProvider", () => ({
  usePeekTableState: () => undefined,
}));

it("keeps a revert visible until the URL reader observes it", async () => {
  let finishSelection!: (success: boolean) => void;
  const replace = vi.mocked(Router.replace);
  replace.mockImplementationOnce(
    () => new Promise((resolve) => (finishSelection = resolve)),
  );
  replace.mockResolvedValueOnce(true);
  const { result, rerender } = renderHook(() =>
    useQueryFilterState([], "dashboard", "test"),
  );

  act(() =>
    result.current[1]([
      {
        column: "Tags",
        type: "arrayOptions",
        operator: "all of",
        value: ["A"],
      },
    ]),
  );
  expect(result.current[0]).toHaveLength(1);
  act(() => result.current[1]([]));
  expect(result.current[0]).toEqual([]);
  expect(replace).toHaveBeenCalledTimes(1);

  const firstWrite = replace.mock.calls[0]?.[0];
  if (typeof firstWrite !== "object" || typeof firstWrite.query !== "object") {
    throw new TypeError("Expected a URL object");
  }
  const intermediate = firstWrite.query?.filter;
  if (typeof intermediate !== "string")
    throw new TypeError("Expected a filter");
  await act(async () => {
    Router.query.filter = intermediate;
    observedFilter = intermediate;
    finishSelection(true);
  });
  expect(replace).toHaveBeenCalledTimes(2);
  expect(replace.mock.calls[1]?.[0]).toMatchObject({
    query: { projectId: "test", filter: "" },
  });
  expect(result.current[0]).toEqual([]);

  observedFilter = "";
  rerender();
  observedFilter = intermediate;
  rerender();
  expect(result.current[0]).toHaveLength(1);
});

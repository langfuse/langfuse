/* oxlint-disable no-promise-executor-return -- baseline before rule enablement */
import { act, renderHook } from "@testing-library/react";
import { type FilterState } from "@langfuse/shared";
import Router from "next/router";
import type * as QueryParams from "use-query-params";
import { expect, it, vi } from "vitest";
import { useColumnFilterState } from "./useColumnFilterState";

vi.mock("next/router", () => {
  const router = {
    asPath: "/datasets/test/compare",
    pathname: "/datasets/[id]/compare",
    isReady: true,
    query: { id: "test" },
    replace: vi.fn(),
  };
  return { default: router, useRouter: () => router };
});

vi.mock("use-query-params", async (importOriginal) => ({
  ...(await importOriginal<typeof QueryParams>()),
  useQueryParam: (_: string, config: QueryParams.QueryParamConfig<unknown>) => [
    config.decode(Router.query.columnFilters),
    vi.fn(),
  ],
}));

it("keeps rapid edits visible while an older URL replacement finishes", async () => {
  let finishFirstWrite!: (success: boolean) => void;
  let finishNextWrite!: (success: boolean) => void;
  const replace = vi.mocked(Router.replace);
  replace
    .mockImplementationOnce(
      () => new Promise((resolve) => (finishFirstWrite = resolve)),
    )
    .mockImplementationOnce(
      () => new Promise((resolve) => (finishNextWrite = resolve)),
    );
  const { result, rerender } = renderHook(useColumnFilterState);
  const first: FilterState = [
    { column: "Tags", type: "arrayOptions", operator: "all of", value: ["A"] },
  ];
  const latest: FilterState = [
    {
      column: "Tags",
      type: "arrayOptions",
      operator: "all of",
      value: ["A", "B"],
    },
  ];

  act(() => result.current.updateColumnFilters("run-1", first));
  expect(result.current.getFiltersForColumnById("run-1")).toEqual(first);
  act(() => {
    result.current.updateColumnFilters("run-1", latest);
    result.current.updateColumnFilters("run-2", first);
  });
  const expected = { "run-1": latest, "run-2": first };
  expect(result.current.columnFilters).toEqual(expected);
  expect(replace).toHaveBeenCalledTimes(1);

  await act(async () => {
    Router.query.columnFilters = JSON.stringify({ "run-1": first });
    finishFirstWrite(true);
    rerender();
  });
  expect(result.current.columnFilters).toEqual(expected);
  expect(replace).toHaveBeenCalledTimes(2);
  expect(replace.mock.calls[1]?.[0]).toMatchObject({
    query: { id: "test", columnFilters: JSON.stringify(expected) },
  });

  await act(async () => {
    finishNextWrite(true);
  });
  expect(result.current.columnFilters).toEqual(expected);

  Router.query.columnFilters = JSON.stringify(expected);
  rerender();
  Router.query.columnFilters = JSON.stringify({});
  rerender();
  expect(result.current.columnFilters).toEqual({});
});

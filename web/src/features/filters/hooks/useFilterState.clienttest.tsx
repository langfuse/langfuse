import { act, renderHook } from "@testing-library/react";
import Router from "next/router";
import { expect, it, vi } from "vitest";
import type * as QueryParams from "use-query-params";
import { useQueryFilterState } from "./useFilterState";

vi.mock("next/router", () => {
  const router = {
    asPath: "/project/test",
    pathname: "/project/[projectId]",
    isReady: true,
    query: { projectId: "test", filter: "" },
    push: vi.fn(),
  };
  return { default: router };
});

vi.mock("next/compat/router", () => ({ useRouter: () => Router }));

vi.mock("use-query-params", async (importOriginal) => ({
  ...(await importOriginal<typeof QueryParams>()),
  useQueryParam: () => [[], vi.fn()],
}));

vi.mock("@/src/components/table/peek/contexts/PeekTableStateProvider", () => ({
  usePeekTableState: () => undefined,
}));

it("writes a revert after the earlier selection finishes", async () => {
  let finishSelection!: (success: boolean) => void;
  const push = vi.mocked(Router.push);
  push.mockImplementationOnce(
    () => new Promise((resolve) => (finishSelection = resolve)),
  );
  push.mockResolvedValueOnce(true);
  const { result } = renderHook(() =>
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
  expect(push).toHaveBeenCalledTimes(1);

  await act(async () => {
    Router.query.filter = "intermediate-selection";
    finishSelection(true);
  });
  expect(push).toHaveBeenCalledTimes(2);
  expect(push.mock.calls[1]?.[0]).toMatchObject({
    query: { projectId: "test", filter: "" },
  });
  expect(result.current[0]).toEqual([]);
});

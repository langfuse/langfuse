import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { type ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { AGENT_NAME_KEYS } from "../lib/discovery";
import { useAgentNameConfirmation } from "./useAgentNameConfirmation";

const { confirmNames } = vi.hoisted(() => ({ confirmNames: vi.fn() }));
vi.mock("@/src/utils/api", () => ({
  api: {
    useUtils: () => ({
      client: { agents: { confirmNames: { query: confirmNames } } },
    }),
  },
}));

afterEach(() => {
  cleanup();
  confirmNames.mockReset();
});

it("keeps exact survivors during partial retries and retires them only after a complete lookup", async () => {
  const prefix = "x".repeat(200);
  const firstName = prefix + " first";
  const secondName = prefix + " second";
  type Response = {
    names: Array<{ name: string; keys: string[] }>;
    partial: boolean;
    capped: boolean;
  };
  let resolve: (response: Response) => void = () => {};
  confirmNames.mockResolvedValueOnce({
    names: [{ name: firstName, keys: [AGENT_NAME_KEYS[0]] }],
    partial: true,
    capped: true,
  });
  confirmNames.mockImplementation(
    () => new Promise<Response>((complete) => (resolve = complete)),
  );
  const client = new QueryClient({
    defaultOptions: { queries: { retryDelay: 0 } },
  });
  const { result } = renderHook(
    () =>
      useAgentNameConfirmation(
        "project",
        [{ name: prefix, keys: [AGENT_NAME_KEYS[0]], estimate: 100 }],
        {
          from: new Date("2026-12-03T00:00:00Z"),
          to: new Date("2026-12-09T23:59:59Z"),
        },
      ).get(prefix),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  await waitFor(() => expect(result.current).toMatchObject({ partial: true }));
  expect(result.current).toMatchObject({
    status: "success",
    names: [{ name: firstName, keys: [AGENT_NAME_KEYS[0]], estimate: null }],
    capped: true,
  });
  await act(async () => {
    if (result.current?.status === "success") {
      result.current.retry();
      result.current.retry();
    }
  });
  await waitFor(() =>
    expect(result.current).toMatchObject({ isRefreshing: true }),
  );
  expect(confirmNames).toHaveBeenCalledTimes(2);
  expect(result.current).toMatchObject({ names: [{ name: firstName }] });
  await act(async () => {
    resolve({
      names: [{ name: secondName, keys: [AGENT_NAME_KEYS[1]] }],
      partial: true,
      capped: false,
    });
  });
  await waitFor(() =>
    expect(result.current).toMatchObject({
      isRefreshing: false,
      names: [{ name: firstName }, { name: secondName }],
    }),
  );
  await act(async () => {
    if (result.current?.status === "success") result.current.retry();
  });
  await waitFor(() =>
    expect(result.current).toMatchObject({ isRefreshing: true }),
  );
  await act(async () => {
    resolve({
      names: [{ name: secondName, keys: [AGENT_NAME_KEYS[1]] }],
      partial: false,
      capped: false,
    });
  });
  await waitFor(() =>
    expect(result.current).toMatchObject({
      isRefreshing: false,
      partial: false,
      names: [{ name: secondName, keys: [AGENT_NAME_KEYS[1]], estimate: null }],
    }),
  );
  client.clear();
});

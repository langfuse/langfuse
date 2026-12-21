import { act, renderHook } from "@testing-library/react";

const { mutateAsync } = vi.hoisted(() => ({ mutateAsync: vi.fn() }));

vi.mock("@/src/utils/api", () => ({
  api: {
    apiKeys: {
      list: {
        useQuery: () => ({
          isSuccess: true,
          isError: false,
          data: { apiKeys: [], totalCount: 0 },
        }),
      },
      create: {
        useMutation: (options: {
          onSuccess: (
            data: { secretKey: string },
            variables: { projectId: string },
          ) => void;
          onSettled: (
            data: unknown,
            error: unknown,
            variables: { projectId: string },
          ) => void;
        }) => ({
          isPending: false,
          mutateAsync: async (variables: { projectId: string }) => {
            try {
              const data = await mutateAsync(variables);
              options.onSuccess(data, variables);
              options.onSettled(data, null, variables);
              return data;
            } catch (error) {
              options.onSettled(undefined, error, variables);
              throw error;
            }
          },
        }),
      },
    },
    useUtils: () => ({
      apiKeys: { invalidate: () => Promise.resolve() },
    }),
  },
  reportNonTrpcError: vi.fn(),
}));

vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: null, status: "unauthenticated" }),
}));

vi.mock("@/src/features/projects/hooks", () => ({
  useQueryProject: () => ({ organization: { id: "org-1" } }),
}));

vi.mock("@/src/features/rbac/utils/checkProjectAccess", () => ({
  useHasProjectAccess: () => true,
}));

vi.mock("@/src/features/posthog-analytics/usePostHogClientCapture", () => ({
  usePostHogClientCapture: () => vi.fn(),
}));

import { useSetupKeys } from "./useSetupKeys";

const renderKeys = (projectId: string) =>
  renderHook((props: { projectId: string }) => useSetupKeys(props.projectId), {
    initialProps: { projectId },
  });

describe("useSetupKeys", () => {
  beforeEach(() => mutateAsync.mockReset());

  it("shows a created key only in the project it was created in, with the project id as the public key", async () => {
    let finish: (data: { secretKey: string }) => void = () => undefined;
    mutateAsync.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const { result, rerender } = renderKeys("project-a");

    act(() => result.current.createKeys("button"));
    // The user switches projects before the key comes back.
    rerender({ projectId: "project-b" });
    await act(async () => finish({ secretKey: "sk-lf-project-a" }));

    // Project A's secret would not authenticate against project B.
    expect(result.current.keys).toEqual({ status: "none" });
    rerender({ projectId: "project-a" });
    expect(result.current.keys).toEqual({
      status: "ready",
      keys: { publicKey: "project-a", secretKey: "sk-lf-project-a" },
    });
  });

  it("makes one key when the path changes again before the first key comes back", async () => {
    mutateAsync.mockResolvedValue({ secretKey: "sk-lf-project-c" });
    const { result } = renderKeys("project-c");

    await act(async () => {
      result.current.createKeys("pathPick");
      result.current.createKeys("pathPick");
    });

    expect(mutateAsync).toHaveBeenCalledTimes(1);
  });

  it("a key on its way for one project neither shows nor blocks in another", async () => {
    mutateAsync.mockReturnValueOnce(new Promise(() => undefined));
    mutateAsync.mockResolvedValueOnce({ secretKey: "sk-lf-project-e" });
    const { result, rerender } = renderKeys("project-d");

    act(() => result.current.createKeys("pathPick"));
    // The real mutation re-renders as it starts; the stub doesn't, so render again.
    rerender({ projectId: "project-d" });
    expect(result.current.keys).toEqual({ status: "creating" });
    rerender({ projectId: "project-e" });

    expect(result.current.keys).toEqual({ status: "none" });
    await act(async () => result.current.createKeys("pathPick"));
    expect(mutateAsync).toHaveBeenCalledTimes(2);
    expect(result.current.keys).toMatchObject({ status: "ready" });
  });

  it("a failed create offers the pick again", async () => {
    mutateAsync.mockRejectedValueOnce(new Error("refused"));
    const { result } = renderKeys("project-f");

    await act(async () => result.current.createKeys("pathPick"));

    expect(result.current.keys).toEqual({ status: "none" });
  });
});

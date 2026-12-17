import { renderHook, waitFor } from "@testing-library/react";
import {
  QueryClient,
  QueryClientProvider,
  useQueries,
  useQuery,
  type UseQueryOptions,
} from "@tanstack/react-query";
import { TRPCClientError } from "@trpc/client";
import { type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useGatewayIngestionNavProjectId } from "@/src/features/ai-gateway/hooks/useGatewayIngestionNavProjectId";
import { useGatewayLaunchTarget } from "@/src/features/ai-gateway/hooks/useGatewayLaunchEligibility";
import { useGatewaySettingsAccess } from "@/src/features/ai-gateway/hooks/useGatewaySettingsAccess";
import { default as useIsFeatureEnabled } from "@/src/features/feature-flags/hooks/useIsFeatureEnabled";
import { useHasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import type * as ApiModule from "@/src/utils/api";
import { createAppQueryClientConfig } from "@/src/utils/api";
import { TrpcNonJsonResponseError } from "@/src/utils/trpcResponseParseError";

const { trpcErrorToastMock, useRouterMock } = vi.hoisted(() => ({
  trpcErrorToastMock: vi.fn(),
  useRouterMock: vi.fn(),
}));

vi.mock("@sentry/nextjs", () => ({
  captureException: vi.fn(),
  addBreadcrumb: vi.fn(),
}));

vi.mock("@/src/utils/trpcErrorToast", () => ({
  trpcErrorToast: trpcErrorToastMock,
}));

vi.mock("next/router", () => ({
  useRouter: useRouterMock,
}));

vi.mock("next-auth/react", () => ({
  useSession: () => ({
    data: { environment: { aiGatewayDeployed: true } },
    status: "authenticated",
    update: vi.fn(),
  }),
}));

vi.mock("@/src/features/rbac/utils/checkOrganizationAccess", () => ({
  useHasOrganizationAccess: vi.fn(),
}));

vi.mock("@/src/features/feature-flags/hooks/useIsFeatureEnabled", () => ({
  default: vi.fn(),
}));

let setupStatusQueryFn =
  vi.fn<(input: { orgId: string }) => Promise<unknown>>();
let getConfigQueryFn = vi.fn<(input: { orgId: string }) => Promise<unknown>>();
let listApiKeysQueryFn = vi.fn<(input: unknown) => Promise<unknown>>();

vi.mock("@/src/utils/api", async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();

  return {
    ...actual,
    api: {
      aiGateway: {
        getSetupStatus: {
          useQuery: (
            input: { orgId: string },
            options?: Omit<UseQueryOptions, "queryKey" | "queryFn">,
          ) =>
            useQuery({
              queryKey: ["aiGateway.getSetupStatus", input],
              queryFn: () => setupStatusQueryFn(input),
              ...options,
            }),
        },
        getConfig: {
          useQuery: (
            input: { orgId: string },
            options?: Omit<UseQueryOptions, "queryKey" | "queryFn">,
          ) =>
            useQuery({
              queryKey: ["aiGateway.getConfig", input],
              queryFn: () => getConfigQueryFn(input),
              ...options,
            }),
        },
      },
      useQueries: (
        callback: (t: {
          aiGateway: {
            getSetupStatus: (
              input: { orgId: string },
              options?: Omit<UseQueryOptions, "queryKey" | "queryFn">,
            ) => UseQueryOptions;
            listApiKeys: (
              input: unknown,
              options?: Omit<UseQueryOptions, "queryKey" | "queryFn">,
            ) => UseQueryOptions;
          };
        }) => ReadonlyArray<UseQueryOptions>,
      ) =>
        useQueries({
          queries: callback({
            aiGateway: {
              getSetupStatus: (input, options) => ({
                queryKey: ["aiGateway.getSetupStatus", input],
                queryFn: () => setupStatusQueryFn(input),
                ...options,
              }),
              listApiKeys: (input, options) => ({
                queryKey: ["aiGateway.listApiKeys", input],
                queryFn: () => listApiKeysQueryFn(input),
                ...options,
              }),
            },
          }),
        }),
    },
  };
});

const forbiddenTrpcError = (message: string) =>
  TRPCClientError.from({
    error: {
      code: -32003,
      message,
      data: {
        code: "FORBIDDEN",
        httpStatus: 403,
        path: "aiGateway.getSetupStatus",
      },
    },
  });

const createTestQueryClient = () => {
  const baseConfig = createAppQueryClientConfig();
  return new QueryClient({
    ...baseConfig,
    defaultOptions: {
      ...baseConfig.defaultOptions,
      queries: {
        ...baseConfig.defaultOptions?.queries,
        retry: false,
      },
    },
  });
};

const createWrapper = (client: QueryClient) => {
  function QueryWrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
  }
  return QueryWrapper;
};

describe("AI gateway setup status gating and error silencing", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    queryClient = createTestQueryClient();
    trpcErrorToastMock.mockReset();
    useRouterMock.mockReturnValue({ query: {} });
    vi.mocked(useHasOrganizationAccess).mockReturnValue(true);
    vi.mocked(useIsFeatureEnabled).mockReturnValue(true);
    setupStatusQueryFn = vi.fn().mockResolvedValue({
      isConfigured: true,
      isRecording: true,
    });
    getConfigQueryFn = vi.fn().mockResolvedValue({
      config: { defaultIngestionProjectId: "project-1" },
    });
    listApiKeysQueryFn = vi.fn().mockResolvedValue({ totalCount: 0 });
  });

  afterEach(() => {
    queryClient.clear();
  });

  it("does not call getSetupStatus from useGatewayIngestionNavProjectId on project routes", async () => {
    useRouterMock.mockReturnValue({ query: { projectId: "project-1" } });
    const organization = {
      id: "org-1",
      name: "Org 1",
      projects: [{ id: "project-1", deletedAt: null }],
    } as Parameters<typeof useGatewayIngestionNavProjectId>[0];

    const { result, rerender } = renderHook(
      () => useGatewayIngestionNavProjectId(organization),
      { wrapper: createWrapper(queryClient) },
    );

    expect(result.current).toBeNull();
    expect(setupStatusQueryFn).not.toHaveBeenCalled();
    expect(getConfigQueryFn).not.toHaveBeenCalled();

    useRouterMock.mockReturnValue({ query: { organizationId: "org-1" } });
    rerender();

    await waitFor(() => {
      expect(result.current).toBe("project-1");
    });
    expect(setupStatusQueryFn).toHaveBeenCalledWith({ orgId: "org-1" });
  });

  it("silences 403 errors from getSetupStatus in useGatewaySettingsAccess without showing a toast", async () => {
    setupStatusQueryFn.mockRejectedValue(forbiddenTrpcError("Forbidden"));

    const { result } = renderHook(() => useGatewaySettingsAccess("org-1"), {
      wrapper: createWrapper(queryClient),
    });

    await waitFor(() => {
      expect(result.current.isSetupStatusPending).toBe(false);
    });

    expect(result.current.isIngestionConfigured).toBeUndefined();
    expect(trpcErrorToastMock).not.toHaveBeenCalled();
    expect(
      queryClient.getQueryCache().find({
        queryKey: ["aiGateway.getSetupStatus", { orgId: "org-1" }],
      })?.meta,
    ).toMatchObject({ silentAllErrors: true });
  });

  it("silences proxy 403 errors from getSetupStatus in useGatewayLaunchTarget and hides the banner", async () => {
    setupStatusQueryFn.mockRejectedValue(
      TRPCClientError.from(new TrpcNonJsonResponseError(403)),
    );

    const { result } = renderHook(
      () =>
        useGatewayLaunchTarget([
          {
            organizationId: "org-1",
            organizationName: "Org 1",
            canManage: true,
          },
        ]),
      { wrapper: createWrapper(queryClient) },
    );

    await waitFor(() => {
      expect(
        queryClient.getQueryState([
          "aiGateway.getSetupStatus",
          { orgId: "org-1" },
        ])?.status,
      ).toBe("error");
    });

    expect(result.current).toBeNull();
    expect(trpcErrorToastMock).not.toHaveBeenCalled();
    expect(
      queryClient.getQueryCache().find({
        queryKey: ["aiGateway.getSetupStatus", { orgId: "org-1" }],
      })?.meta,
    ).toMatchObject({ silentAllErrors: true });
  });
});

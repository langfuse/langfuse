import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { useFilteredNavigation } from "@/src/components/layouts/app-layout/hooks/useFilteredNavigation";
import { env } from "@/src/env.mjs";

const { mockCloudStatusUseQuery, mockUseSession, mockUseRouter } = vi.hoisted(
  () => ({
    mockCloudStatusUseQuery: vi.fn(),
    mockUseSession: vi.fn(),
    mockUseRouter: vi.fn(),
  }),
);

vi.mock("next/router", () => ({
  useRouter: () => mockUseRouter(),
}));

vi.mock("next-auth/react", () => ({
  useSession: () => mockUseSession(),
}));

vi.mock("@/src/utils/api", () => {
  const noopQuery = {
    useQuery: () => ({
      data: undefined,
      isLoading: false,
      isPending: false,
      isError: false,
    }),
  };

  return {
    api: {
      cloudStatus: {
        getStatus: {
          useQuery: (input: unknown, options: unknown) =>
            mockCloudStatusUseQuery(input, options),
        },
      },
      uiCustomization: {
        get: noopQuery,
      },
      aiGateway: {
        getSetupStatus: noopQuery,
        getConfig: noopQuery,
      },
      v4Transition: {
        migrationActions: noopQuery,
      },
    },
  };
});

describe("useFilteredNavigation", () => {
  const originalCloudRegion = env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION;

  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(env, { NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: "DEV" });
    mockUseRouter.mockReturnValue({
      pathname: "/project/[projectId]",
      asPath: "/project/project-1",
      query: { projectId: "project-1" },
    });
    mockCloudStatusUseQuery.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
    });
  });

  afterEach(() => {
    Object.assign(env, {
      NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: originalCloudRegion,
    });
  });

  it("silences all errors on cloudStatus.getStatus and hides the incident nav item when status is unavailable", () => {
    const session = createSession({
      organizations: [
        {
          id: "org-1",
          role: "OWNER",
          plan: "cloud:team",
          projects: [{ id: "project-1" }],
        },
      ],
    });
    const organization = session.user.organizations[0]!;
    mockUseSession.mockReturnValue({
      status: "authenticated",
      data: session,
      update: vi.fn(),
    });

    const { result, rerender } = renderHook(() =>
      useFilteredNavigation(session, organization),
    );

    expect(mockCloudStatusUseQuery).toHaveBeenLastCalledWith(
      undefined,
      expect.objectContaining({
        enabled: true,
        meta: { silentAllErrors: true },
      }),
    );
    expect(
      result.current.secondaryNavigation.flattened.some(
        (item) => item.title === "Cloud status",
      ),
    ).toBe(false);

    mockCloudStatusUseQuery.mockReturnValue({
      data: { status: "degraded" },
      isLoading: false,
      isError: false,
    });
    rerender();

    expect(
      result.current.secondaryNavigation.flattened.some(
        (item) => item.title === "Cloud status",
      ),
    ).toBe(true);
  });
});

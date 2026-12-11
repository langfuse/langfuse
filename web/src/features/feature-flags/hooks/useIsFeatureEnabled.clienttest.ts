import { testFeatureFlags } from "@/src/__tests__/fixtures/feature-flags";
import { renderHook } from "@testing-library/react";
import { useSession } from "next-auth/react";

import useIsFeatureEnabled from "./useIsFeatureEnabled";
import { useInternalFeaturesEnabled } from "./useInternalFeaturesEnabled";
import { INTERNAL_FEATURE_FLAG } from "../available-flags";

vi.mock("next-auth/react", () => ({
  useSession: vi.fn(),
}));

const mockSession = ({
  aiGateway,
  email,
  enableExperimentalFeatures = false,
  internalFeatures,
  sessionViewV2 = false,
}: {
  aiGateway: boolean;
  email?: string;
  enableExperimentalFeatures?: boolean;
  internalFeatures?: boolean;
  sessionViewV2?: boolean;
}) => {
  vi.mocked(useSession).mockReturnValue({
    data: {
      environment: { enableExperimentalFeatures },
      user: {
        email,
        featureFlags: testFeatureFlags({
          aiGateway: false,
          sessionViewV2,
          [INTERNAL_FEATURE_FLAG]: internalFeatures,
        }),
        organizations: [
          {
            id: "org-1",
            featureFlags: testFeatureFlags({ aiGateway }),
            projects: [],
          },
        ],
      },
    },
  } as unknown as ReturnType<typeof useSession>);
};

describe("useIsFeatureEnabled", () => {
  it.each([false, true])(
    "honors session view opt-in (%s), independent of internal access",
    (sessionViewV2) => {
      mockSession({
        aiGateway: false,
        email: "staff@clickhouse.com",
        enableExperimentalFeatures: false,
        internalFeatures: true,
        sessionViewV2,
      });
      const { result, rerender } = renderHook(() =>
        useIsFeatureEnabled("sessionViewV2", {
          projectId: "project-1",
        }),
      );
      expect(result.current).toBe(sessionViewV2);

      mockSession({ aiGateway: false, sessionViewV2 });
      rerender();
      expect(result.current).toBe(sessionViewV2);
    },
  );
  it("enables the session preview on experimental deployments", () => {
    mockSession({
      aiGateway: false,
      enableExperimentalFeatures: true,
      sessionViewV2: false,
    });
    const { result } = renderHook(() => useIsFeatureEnabled("sessionViewV2"));
    expect(result.current).toBe(true);
  });
  it("honors preview preferences for internal users while preserving the deployment override", () => {
    mockSession({ aiGateway: false, email: "staff@clickhouse.com" });
    const { result, rerender } = renderHook(() =>
      useIsFeatureEnabled("sessionViewV2"),
    );
    expect(result.current).toBe(false);

    mockSession({
      aiGateway: false,
      email: "staff@clickhouse.com",
      enableExperimentalFeatures: true,
    });
    rerender();
    expect(result.current).toBe(true);
  });

  it.each([
    {
      email: "staff@clickhouse.com",
      internalFeatures: false,
      enableExperimentalFeatures: true,
      expected: false,
    },
    {
      email: "staff@clickhouse.com",
      internalFeatures: true,
      enableExperimentalFeatures: false,
      expected: true,
    },
    {
      email: "user@example.com",
      internalFeatures: true,
      enableExperimentalFeatures: false,
      expected: false,
    },
  ])(
    "resolves internal view as $expected for $email / $internalFeatures preference",
    ({ expected, ...options }) => {
      mockSession({ aiGateway: false, ...options });
      const { result } = renderHook(() => useInternalFeaturesEnabled());
      expect(result.current).toBe(expected);
    },
  );

  it.each([
    ["member@langfuse.com", true],
    ["MEMBER@CLICKHOUSE.COM", true],
    ["member@sub.langfuse.com", false],
    ["member@clickhouse.com.example.org", false],
    ["member@notclickhouse.com", false],
  ] as const)("internal view for %s: %s", (email, expected) => {
    mockSession({
      aiGateway: false,
      email,
    });
    const { result } = renderHook(() => ({
      internal: useInternalFeaturesEnabled(),
      aiGateway: useIsFeatureEnabled("aiGateway"),
    }));
    expect(result.current).toEqual({
      internal: expected,
      aiGateway: false,
    });
  });

  it("requires explicit opt-in for restricted flags even for internal users on experimental deployments", () => {
    mockSession({
      aiGateway: false,
      email: "staff@clickhouse.com",
      enableExperimentalFeatures: true,
    });
    const { result, rerender } = renderHook(() =>
      useIsFeatureEnabled("aiGateway", { organizationId: "org-1" }),
    );
    expect(result.current).toBe(false);

    mockSession({ aiGateway: true });
    rerender();
    expect(result.current).toBe(true);
  });
});

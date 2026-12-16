import { render, screen } from "@testing-library/react";
import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { useSession } from "next-auth/react";
import { testFeatureFlags } from "@/src/__tests__/fixtures/feature-flags";

import { ControlledFeaturePreviewModal } from "./ControlledFeaturePreviewModal";

const mocks = vi.hoisted(() => ({ mutate: vi.fn(), isV4: true }));

vi.mock("next-auth/react", () => ({ useSession: vi.fn() }));
vi.mock("@/src/features/events/hooks/useReadPath", () => ({
  useReadPath: () => ({ isV4: mocks.isV4 }),
  V4_PREVIEW_LABEL: "Fast (Preview)",
}));
vi.mock("@/src/features/events/lib/v4PreviewLabel", () => ({
  useReadPath: () => ({ isV4: mocks.isV4 }),
  V4_PREVIEW_LABEL: "Fast (Preview)",
}));
vi.mock("@/src/features/posthog-analytics/usePostHogClientCapture", () => ({
  usePostHogClientCapture: () => vi.fn(),
}));
vi.mock("@/src/utils/api", () => ({
  api: {
    userAccount: {
      setFeaturePreviewEnabled: {
        useMutation: () => ({ mutate: mocks.mutate, isPending: false }),
      },
    },
  },
}));

vi.mock("next/image", () => ({
  default: ({ alt }: { alt: string }) => <span role="img" aria-label={alt} />,
}));

describe("ControlledFeaturePreviewModal", () => {
  beforeEach(() => {
    mocks.mutate.mockClear();
    mocks.isV4 = true;
  });

  it("hides retired session previews despite stored opt-ins", () => {
    mocks.isV4 = false;
    vi.mocked(useSession).mockReturnValue({
      data: createSession({
        user: {
          featureFlags: testFeatureFlags({
            sessionViewV2: true,
            sessionViewV2Timeline: true,
          }),
        },
        environment: { enableExperimentalFeatures: false },
      }),
      status: "authenticated",
      update: vi.fn(),
    });
    render(<ControlledFeaturePreviewModal open onOpenChange={vi.fn()} />);
    expect(
      screen.queryByRole("button", { name: /^Redesigned Session View/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("switch", { name: "Toggle Session Timeline" }),
    ).not.toBeInTheDocument();
  });
});

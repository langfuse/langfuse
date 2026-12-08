import { fireEvent, render, screen, within } from "@testing-library/react";
import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { useSession } from "next-auth/react";
import { testFeatureFlags } from "@/src/__tests__/fixtures/feature-flags";

import { ControlledFeaturePreviewModal } from "./ControlledFeaturePreviewModal";

const mocks = vi.hoisted(() => ({ mutate: vi.fn(), isV4: true }));

vi.mock("next-auth/react", () => ({ useSession: vi.fn() }));
vi.mock("next/router", () => ({ useRouter: () => ({ query: {} }) }));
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
    useUtils: () => ({
      dashboard: { invalidate: vi.fn() },
      dashboardWidgets: { invalidate: vi.fn() },
    }),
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

  it.each(["member@example.com", "member@langfuse.com"])(
    "offers dashboard opt-in without V4 or an Internal view override (%s)",
    (email) => {
      mocks.isV4 = false;
      vi.mocked(useSession).mockReturnValue({
        data: createSession({
          user: {
            email,
            featureFlags: testFeatureFlags({ internalFeatures: true }),
          },
          environment: { enableExperimentalFeatures: false },
        }),
        status: "authenticated",
        update: vi.fn(),
      });
      render(<ControlledFeaturePreviewModal open onOpenChange={vi.fn()} />);
      const toggle = screen.getByRole("switch", {
        name: "Toggle New dashboards",
      });
      expect(toggle).not.toBeChecked();
      expect(toggle).toBeEnabled();
      fireEvent.click(toggle);
      expect(mocks.mutate).toHaveBeenCalledWith({
        flag: "dashboardWidgets",
        enabled: true,
      });
    },
  );

  it("keeps session previews unavailable on the legacy read path despite stored opt-ins", () => {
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
    const sessionPreviewButton = screen.getByRole("button", {
      name: /^Redesigned Session View/,
    });
    expect(
      within(sessionPreviewButton).getByText("Unavailable"),
    ).toBeInTheDocument();
    fireEvent.click(sessionPreviewButton);
    for (const name of [
      "Toggle Redesigned Session View",
      "Toggle Session Timeline",
    ]) {
      const toggle = screen.getByRole("switch", { name });
      expect(toggle).not.toBeChecked();
      expect(toggle).toBeDisabled();
    }
  });
});

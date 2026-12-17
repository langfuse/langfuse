import { fireEvent, render, screen, within } from "@testing-library/react";
import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { useSession } from "next-auth/react";
import { testFeatureFlags } from "@/src/__tests__/fixtures/feature-flags";

import { ControlledFeaturePreviewModal } from "./ControlledFeaturePreviewModal";

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  reportTrpcErrorWithoutToast: vi.fn(),
  mutationOptions: undefined as
    | {
        onError?: (error: Error, variables: { flag: string }) => void;
      }
    | undefined,
  isV4: true,
}));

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
  getTrpcErrorCode: () => undefined,
  reportTrpcErrorWithoutToast: mocks.reportTrpcErrorWithoutToast,
  api: {
    userAccount: {
      setFeaturePreviewEnabled: {
        useMutation: (options?: typeof mocks.mutationOptions) => {
          mocks.mutationOptions = options;
          return { mutate: mocks.mutate, isPending: false };
        },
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

  it("shows an inline error next to the toggle when updating a preview fails", () => {
    mocks.mutate.mockImplementation((variables: { flag: string }) => {
      mocks.mutationOptions?.onError?.(
        new Error("Could not update setting"),
        variables,
      );
    });
    vi.mocked(useSession).mockReturnValue({
      data: createSession({
        user: {
          featureFlags: testFeatureFlags({
            sessionViewV2: false,
            sessionViewV2Timeline: false,
          }),
        },
        environment: { enableExperimentalFeatures: false },
      }),
      status: "authenticated",
      update: vi.fn(),
    });
    render(<ControlledFeaturePreviewModal open onOpenChange={vi.fn()} />);

    fireEvent.click(
      screen.getByRole("button", { name: /^Redesigned Session View/ }),
    );
    fireEvent.click(
      screen.getByRole("switch", { name: "Toggle Redesigned Session View" }),
    );

    expect(
      screen
        .getAllByRole("alert")
        .some((node) => node.textContent?.includes("Could not update setting")),
    ).toBe(true);
    expect(mocks.reportTrpcErrorWithoutToast).toHaveBeenCalledOnce();
  });
});

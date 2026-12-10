import { render, screen } from "@testing-library/react";
import { useRouter } from "next/router";
import type { Mock } from "vitest";
import SessionsPage from "./SessionsPage";

vi.mock("next/router", () => ({
  useRouter: vi.fn(),
}));

vi.mock("@/src/features/sessions/SessionsTable", () => ({
  default: ({ projectId }: { projectId: string }) => (
    <div data-testid="sessions-table">{projectId}</div>
  ),
}));

vi.mock("@/src/components/layouts/Page", () => ({
  default: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock("@/src/features/events/hooks/useReadPath", () => ({
  useReadPath: () => ({ isV4: true }),
}));

vi.mock("@/src/features/onboarding/featureState/hooks/useFeatureFacts", () => ({
  useFeatureFacts: () => ({ facts: { status: "known" }, retry: vi.fn() }),
}));

vi.mock(
  "@/src/features/onboarding/featureState/fns/resolveFeatureState",
  () => ({
    resolveFeatureState: () => ({ name: "ready" }),
  }),
);

vi.mock(
  "@/src/features/onboarding/featureState/constants/featureEntries",
  () => ({
    FEATURE_ENTRIES: { sessions: {} },
  }),
);

vi.mock(
  "@/src/features/onboarding/featureState/ConnectedFeatureEmptyState",
  () => ({
    ConnectedFeatureEmptyState: () => null,
  }),
);

vi.mock(
  "@/src/features/onboarding/featureState/components/TableReveal/TableReveal",
  () => ({
    TableReveal: ({
      children,
    }: {
      children: (isShown: boolean) => React.ReactNode;
    }) => children(true),
  }),
);

function mockQuery(query: Record<string, string | undefined>) {
  (useRouter as Mock).mockReturnValue({ query, isReady: false });
}

describe("SessionsPage", () => {
  test("does not mount the sessions table before projectId hydrates", () => {
    mockQuery({});

    render(<SessionsPage />);

    expect(screen.queryByTestId("sessions-table")).not.toBeInTheDocument();
  });
});

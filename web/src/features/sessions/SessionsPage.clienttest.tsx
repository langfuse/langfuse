import { render, screen } from "@testing-library/react";
import { type ComponentProps, type ReactNode } from "react";
import { vi } from "vitest";
import SessionsPage from "./SessionsPage";
import { type default as Page } from "@/src/components/layouts/Page";

vi.mock("next/router", () => ({
  useRouter: () => ({ query: {}, isReady: false }),
}));

vi.mock("@/src/features/events/hooks/useReadPath", () => ({
  useReadPath: () => ({ isV4: true }),
}));

vi.mock("@/src/features/onboarding/featureState/hooks/useFeatureFacts", () => ({
  useFeatureFacts: () => ({
    facts: { status: "loading" },
    retry: () => undefined,
  }),
}));

vi.mock("@/src/components/layouts/Page", () => ({
  default: ({ children }: ComponentProps<typeof Page>) => (
    <div data-testid="page">{children}</div>
  ),
}));

vi.mock("@/src/features/sessions/SessionsTable", () => ({
  default: () => <div data-testid="sessions-table" />,
}));

vi.mock(
  "@/src/features/onboarding/featureState/ConnectedFeatureEmptyState",
  () => ({
    ConnectedFeatureEmptyState: () => <div data-testid="empty-state" />,
  }),
);

vi.mock(
  "@/src/features/onboarding/featureState/components/TableReveal/TableReveal",
  () => ({
    TableReveal: ({
      children,
    }: {
      children: (isShown: boolean) => ReactNode;
    }) => <>{children(true)}</>,
  }),
);

it("does not mount SessionsTable before projectId hydrates", () => {
  // Hard navigation of a statically-optimized /project/[projectId]/sessions
  // route: first render has an empty query, so `router.query.projectId as
  // string` is undefined. The table must not fire tRPC with that input.
  render(<SessionsPage />);

  expect(screen.queryByTestId("sessions-table")).not.toBeInTheDocument();
});

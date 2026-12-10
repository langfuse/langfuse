import { render, screen } from "@testing-library/react";
import { type ComponentProps } from "react";
import { vi } from "vitest";
import SessionsPage from "./SessionsPage";
import { type default as Page } from "@/src/components/layouts/Page";

const mocks = vi.hoisted(() => ({
  query: {} as Record<string, string | string[] | undefined>,
}));

vi.mock("next/router", () => ({
  useRouter: () => ({ query: mocks.query }),
}));

vi.mock("@/src/features/events/hooks/useReadPath", () => ({
  useReadPath: () => ({ isV4: true }),
}));

vi.mock("@/src/features/onboarding/featureState/hooks/useFeatureFacts", () => ({
  useFeatureFacts: () => ({
    facts: { status: "loading" },
    retry: vi.fn(),
  }),
}));

vi.mock("@/src/components/layouts/Page", () => ({
  default: ({ children }: ComponentProps<typeof Page>) => <div>{children}</div>,
}));

vi.mock("@/src/features/sessions/SessionsTable", () => ({
  default: () => <div data-testid="sessions-table" />,
}));

vi.mock(
  "@/src/features/onboarding/featureState/components/TableReveal/TableReveal",
  () => ({
    TableReveal: ({
      children,
    }: {
      children: (isShown: boolean) => React.ReactNode;
    }) => <>{children(true)}</>,
  }),
);

vi.mock(
  "@/src/features/onboarding/featureState/ConnectedFeatureEmptyState",
  () => ({
    ConnectedFeatureEmptyState: () => null,
  }),
);

it("does not mount the sessions table while projectId has not hydrated", () => {
  // Pages-router first render of a statically-optimized dynamic route: query is
  // empty, so `router.query.projectId as string` is undefined. The feature
  // check stays in loading, which would otherwise mount SessionsTable and fire
  // tRPC with projectId: null (400 "projectId is required").
  mocks.query = {};
  render(<SessionsPage />);
  expect(screen.queryByTestId("sessions-table")).not.toBeInTheDocument();
});

it("mounts the sessions table once projectId is a string", () => {
  mocks.query = { projectId: "project-1" };
  render(<SessionsPage />);
  expect(screen.getByTestId("sessions-table")).toBeInTheDocument();
});

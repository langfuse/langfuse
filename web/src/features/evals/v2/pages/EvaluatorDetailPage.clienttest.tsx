import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  routerQuery: {
    projectId: "project-1",
    evaluatorId: "missing-eval",
  },
  routerIsReady: true,
  evaluatorQuery: vi.fn(),
  listRulesForEvaluatorQuery: vi.fn(),
  canViewTraceTranscriptsEvals: vi.fn(() => true),
  hasProjectAccess: vi.fn(() => true),
}));

vi.mock("next/router", () => ({
  useRouter: () => ({
    query: mocks.routerQuery,
    isReady: mocks.routerIsReady,
    asPath: "/project/project-1/evals/missing-eval",
    push: vi.fn(),
  }),
}));

vi.mock("@/src/utils/api", () => ({
  api: {
    evalsV2: {
      get: {
        useQuery: (...args: unknown[]) => mocks.evaluatorQuery(...args),
      },
      rules: {
        listRulesForEvaluator: {
          useQuery: (...args: unknown[]) =>
            mocks.listRulesForEvaluatorQuery(...args),
        },
      },
    },
  },
  shouldRetryResourceQuery: vi.fn(),
}));

vi.mock("@/src/features/evals/transcriptEvalsAccess", () => ({
  useCanViewTraceTranscriptsEvals: () => mocks.canViewTraceTranscriptsEvals(),
}));

vi.mock("@/src/features/rbac/utils/checkProjectAccess", () => ({
  useHasProjectAccess: () => mocks.hasProjectAccess(),
}));

vi.mock("@/src/components/ErrorPage", () => ({
  ErrorPage: ({
    title,
    message,
    additionalButton,
    additionalButtons,
  }: {
    title?: string;
    message: string;
    additionalButton?: { label: string; href?: string };
    additionalButtons?: ReadonlyArray<{ label: string; href?: string }>;
  }) => (
    <div data-testid="error-page">
      <h1>{title}</h1>
      <p>{message}</p>
      {additionalButton ? (
        <a href={additionalButton.href}>{additionalButton.label}</a>
      ) : null}
      {additionalButtons?.map((button) => (
        <span key={button.label}>{button.label}</span>
      ))}
    </div>
  ),
}));

vi.mock(
  "@/src/features/evals/v2/components/Evaluators/EvaluatorSetupLoadingPage/EvaluatorSetupLoadingPage",
  () => ({
    EvaluatorSetupLoadingPage: () => <div data-testid="loading-page" />,
  }),
);

vi.mock("./EvaluatorSetupPage", () => ({
  EvaluatorSetupPage: () => <div data-testid="setup-page" />,
}));

import EvaluatorDetailPage from "./EvaluatorDetailPage";

describe("EvaluatorDetailPage", () => {
  beforeEach(() => {
    mocks.routerQuery = {
      projectId: "project-1",
      evaluatorId: "missing-eval",
    };
    mocks.routerIsReady = true;
    mocks.evaluatorQuery.mockReset();
    mocks.listRulesForEvaluatorQuery.mockReset();
    mocks.listRulesForEvaluatorQuery.mockReturnValue({
      isPending: false,
      isError: true,
      data: undefined,
      error: { data: { httpStatus: 404, code: "NOT_FOUND" } },
    });
  });

  it("silences 404 toasts on both queries and renders a full-page not-found ErrorPage", () => {
    mocks.evaluatorQuery.mockReturnValue({
      isPending: false,
      isError: true,
      isFetching: false,
      data: undefined,
      error: {
        data: { httpStatus: 404, code: "NOT_FOUND" },
        message: "Evaluator not found",
      },
      refetch: vi.fn(),
    });

    render(<EvaluatorDetailPage />);

    expect(mocks.evaluatorQuery).toHaveBeenCalledWith(
      { projectId: "project-1", evaluatorId: "missing-eval" },
      expect.objectContaining({
        meta: { silentAllErrors: true },
      }),
    );
    expect(mocks.listRulesForEvaluatorQuery).toHaveBeenCalledWith(
      { projectId: "project-1", evaluatorId: "missing-eval" },
      expect.objectContaining({
        meta: { silentAllErrors: true },
      }),
    );

    const errorPage = screen.getByTestId("error-page");
    expect(errorPage).toHaveTextContent("Evaluator not found");
    expect(errorPage).toHaveTextContent(
      "This evaluator doesn't exist or has been deleted.",
    );
    expect(
      screen.getByRole("link", { name: "Back to evaluators" }),
    ).toHaveAttribute("href", "/project/project-1/evals");
  });

  it("renders an access denied ErrorPage on 403", () => {
    mocks.evaluatorQuery.mockReturnValue({
      isPending: false,
      isError: true,
      isFetching: false,
      data: undefined,
      error: {
        data: { httpStatus: 403, code: "FORBIDDEN" },
        message: "Forbidden",
      },
      refetch: vi.fn(),
    });

    render(<EvaluatorDetailPage />);

    const errorPage = screen.getByTestId("error-page");
    expect(errorPage).toHaveTextContent("Access denied");
    expect(errorPage).toHaveTextContent(
      "You don't have access to this evaluator.",
    );
  });
});

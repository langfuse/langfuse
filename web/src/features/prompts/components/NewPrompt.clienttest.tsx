import { render, screen } from "@testing-library/react";
import { SessionProvider } from "next-auth/react";
import { type PropsWithChildren } from "react";
import { QueryParamProvider } from "use-query-params";
import { WindowHistoryAdapter } from "use-query-params/adapters/window";
import { afterEach, expect, it, vi } from "vitest";
import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { NewPrompt } from "./NewPrompt";

vi.mock("next/router", () => ({
  useRouter: () => ({ query: { projectId: "p1" }, asPath: location.pathname }),
}));

vi.mock("@/src/utils/api", () => ({
  api: {
    prompts: {
      byId: {
        useQuery: () => ({
          data: null,
          isLoading: false,
          isPending: false,
          isError: false,
        }),
      },
    },
  },
  shouldRetryResourceQuery: vi.fn(),
}));

vi.mock("@/src/components/layouts/Page", () => ({
  default: ({ children }: PropsWithChildren) => children,
}));

vi.mock("./NewPromptForm/NewPromptForm", () => ({
  NewPromptForm: () => <form aria-label="New prompt" />,
}));

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

it("keeps the creation form closed when the requested version is missing", () => {
  window.history.replaceState(
    null,
    "",
    "/project/p1/prompts/new?promptId=gone",
  );
  render(
    <SessionProvider session={createSession()}>
      <QueryParamProvider adapter={WindowHistoryAdapter}>
        <NewPrompt />
      </QueryParamProvider>
    </SessionProvider>,
  );

  expect(screen.queryByRole("form")).not.toBeInTheDocument();
  expect(
    screen.getByRole("heading", { name: "Prompt version not found" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Back to prompts" })).toHaveAttribute(
    "href",
    "/project/p1/prompts",
  );
});

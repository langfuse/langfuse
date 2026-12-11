import { agentScopeFromSelection } from "../lib/agentScope";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LayerContext } from "@/src/context/LayerContext/useLayerContainer.pure";
import { AGENT_NAME_KEYS } from "../lib/discovery";
import { AgentFilter } from "./AgentFilter";

const state = vi.hoisted(() => ({
  allowed: false,
  fetchFacet: vi.fn(),
  list: vi.fn(),
  confirmNames: vi.fn(),
}));

vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { id: "synthetic-user" } } }),
}));
vi.mock("../hooks/useCanViewAgents", () => ({
  useCanViewAgents: () => state.allowed,
}));
vi.mock("@/src/utils/api", () => ({
  api: {
    useUtils: () => ({
      client: {
        events: {
          metadataValues: { query: state.fetchFacet },
          all: { query: state.list },
          batchIO: { query: state.confirmNames },
        },
      },
    }),
  },
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
  state.allowed = false;
  state.fetchFacet.mockReset();
  state.list.mockReset();
  state.confirmNames.mockReset();
});

it("gates one discovery owner and exposes only exact confirmed names to its composed control", async () => {
  const prefix = "x".repeat(200);
  const exactName = prefix + " exact";
  state.fetchFacet.mockResolvedValue([
    { value: "Planner", count: 2 },
    { value: prefix, count: 1 },
  ]);
  state.list.mockImplementation(({ filter }) =>
    Promise.resolve({
      observations: filter.some(
        (value: { key?: string }) => value.key === AGENT_NAME_KEYS[0],
      )
        ? [
            {
              id: "run",
              traceId: "trace",
              startTime: new Date("2026-12-05T00:00:00Z"),
            },
          ]
        : [],
      hasMore: false,
    }),
  );
  const confirmation = [
    {
      id: "run",
      traceId: "trace",
      metadata: JSON.stringify({ [AGENT_NAME_KEYS[0]]: exactName }),
    },
  ];
  let finishConfirmation = () => {};
  state.confirmNames.mockReturnValue(
    new Promise<typeof confirmation>((resolve) => {
      finishConfirmation = () => resolve(confirmation);
    }),
  );
  const client = new QueryClient();
  let value: string | null = null;
  let requireRun = false;
  let rerender: ReturnType<typeof render>["rerender"] = () => {};
  const view = () => (
    <QueryClientProvider client={client}>
      <LayerContext.Provider value={null}>
        <AgentFilter
          projectId="synthetic-project"
          dateRange={{
            from: new Date("2026-12-03T00:00:00Z"),
            to: new Date("2026-12-09T23:59:59Z"),
          }}
          value={value}
          onValueChange={() => {}}
          requireRun={requireRun}
          onRequireRunChange={(next) => {
            requireRun = next;
            rerender(view());
          }}
          fallback={<span>Ordinary search</span>}
        >
          {({ control, observed }) => (
            <>
              {control}
              <output data-testid="scope">
                {JSON.stringify(agentScopeFromSelection(value, requireRun))}
              </output>
              <output data-testid="suggestions">
                {JSON.stringify(observed)}
              </output>
            </>
          )}
        </AgentFilter>
      </LayerContext.Provider>
    </QueryClientProvider>
  );
  ({ rerender } = render(view()));
  expect(screen.getByText("Ordinary search")).toBeInTheDocument();
  expect(state.fetchFacet).not.toHaveBeenCalled();

  state.allowed = true;
  rerender(view());
  await waitFor(() =>
    expect(screen.getByTestId("suggestions")).toHaveTextContent(
      JSON.stringify([{ value: "Planner" }]),
    ),
  );
  expect(state.fetchFacet).toHaveBeenCalledTimes(3);
  await waitFor(() => expect(state.confirmNames).toHaveBeenCalledTimes(1));

  await act(async () => finishConfirmation());
  await waitFor(() =>
    expect(screen.getByTestId("suggestions")).toHaveTextContent(
      JSON.stringify([{ value: "Planner" }, { value: exactName }]),
    ),
  );
  expect(state.confirmNames).toHaveBeenCalledTimes(1);
  expect(state.fetchFacet).toHaveBeenCalledTimes(3);
  const toggle = screen.getByRole("button", {
    name: "Recorded starts",
  });
  expect(toggle).toHaveAttribute("aria-pressed", "false");
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByTestId("scope")).toHaveTextContent(
    JSON.stringify({ requireRun: true }),
  );
  value = "Planner";
  rerender(view());
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute("aria-pressed", "false");
  expect(screen.getByTestId("scope")).toHaveTextContent(
    JSON.stringify({ name: "Planner" }),
  );
  client.clear();
});

import { type ComponentProps } from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import superjson from "superjson";
import { type FilterState } from "@langfuse/shared";
import { type default as Page } from "@/src/components/layouts/Page";
import { ClipboardProvider } from "@/src/context/ClipboardContext/ClipboardProvider";
import { LayerProvider } from "@/src/context/LayerContext/LayerContext";
import { api } from "@/src/utils/api";
import DashboardDetailPage from "./DashboardDetailPage";

const mocks = vi.hoisted(() => ({
  router: {
    isReady: true,
    pathname: "/project/[projectId]/dashboards/[dashboardId]",
    query: { projectId: "project", dashboardId: "dashboard" },
  },
  session: {
    status: "authenticated",
    data: { user: { organizations: [] }, environment: {} },
  },
  queryParams: [{}, vi.fn()],
}));

vi.mock("next/router", () => ({ useRouter: () => mocks.router }));
vi.mock("next-auth/react", () => ({ useSession: () => mocks.session }));
vi.mock("use-query-params", async () => {
  const { useState } = await import("react");
  return {
    StringParam: {},
    useQueryParam: () => useState<string | null>(),
    useQueryParams: () => mocks.queryParams,
  };
});
vi.mock("@/src/features/rbac/utils/checkProjectAccess", () => ({
  useHasProjectAccess: () => true,
}));
vi.mock("@/src/components/layouts/Page", () => ({
  default: ({ children, headerProps }: ComponentProps<typeof Page>) => (
    <>
      {headerProps.actionButtonsLeft}
      {headerProps.actionButtonsRight}
      {children}
    </>
  ),
}));

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const userFilter = (value: string): FilterState => [
  { column: "user", type: "string", operator: "=", value },
];

const responses: Record<string, unknown> = {
  "dashboard.getDashboard": {
    id: "dashboard",
    name: "Dashboard",
    description: "",
    owner: "PROJECT",
    filters: userFilter("bob"),
    definition: {
      widgets: [
        {
          id: "placement",
          widgetId: "widget",
          type: "widget",
          x: 0,
          y: 0,
          x_size: 6,
          y_size: 6,
        },
      ],
    },
  },
  "dashboardWidgets.get": {
    id: "widget",
    name: "Widget",
    description: "",
    owner: "PROJECT",
    view: "traces",
    dimensions: [],
    metrics: [{ measure: "count", agg: "count" }],
    filters: [],
    chartType: "NUMBER",
    chartConfig: { type: "NUMBER" },
    minVersion: 1,
    definition: null,
  },
};

it("queries a widget once after typing a filter value and saves the typed value", async () => {
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const queriedUsers: unknown[] = [];
  const savedFilters: unknown[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (request, init) => {
    const url = new URL(String(request));
    const isBatch = url.searchParams.has("batch");
    const input = JSON.parse(
      url.searchParams.get("input") ?? String(init?.body ?? "{}"),
    );
    const results = url.pathname
      .split("/")
      .at(-1)!
      .split(",")
      .map((procedure, index) => {
        const { json } = (isBatch ? input[index] : input) ?? {};
        if (procedure === "dashboard.executeQuery") {
          queriedUsers.push(
            json.query.filters.find(
              (filter: FilterState[number]) => filter.type === "string",
            )?.value,
          );
        }
        if (procedure === "dashboard.updateDashboardFilters") {
          savedFilters.push(json.filters);
        }
        return {
          result: { data: superjson.serialize(responses[procedure] ?? []) },
        };
      });
    return Response.json(isBatch ? results : results[0]);
  });

  const TestPage = api.withTRPC(DashboardDetailPage);
  render(
    <LayerProvider>
      <ClipboardProvider>
        <TestPage />
      </ClipboardProvider>
    </LayerProvider>,
  );
  await waitFor(() => expect(queriedUsers).toEqual(["bob"]));

  fireEvent.click(screen.getByRole("button", { name: "Filters (1)" }));
  const value = await screen.findByRole("textbox", { name: "Value" });
  for (const text of ["a", "an", "ann", "anna"]) {
    fireEvent.change(value, { target: { value: text } });
    expect(value).toHaveValue(text);
    // Lets the queries of an unpaused change go out.
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  }
  fireEvent.click(screen.getByText("Save Filters"));
  await waitFor(() => expect(savedFilters).toEqual([userFilter("anna")]));
  await waitFor(() => expect(queriedUsers.at(-1)).toBe("anna"), {
    timeout: 5_000,
  });
  expect(queriedUsers).toEqual(["bob", "anna"]);
});

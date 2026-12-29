import { useState } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type Monitor,
  MonitorNoDataModeSchema,
  MonitorSeveritySchema,
  MonitorStatusSchema,
  MonitorThresholdOperatorSchema,
} from "@langfuse/shared/monitors";
import { LayerProvider } from "@/src/context/LayerContext/LayerContext";

const {
  routerReplace,
  suggestNameMutateAsync,
  updateBehavior,
  filterOptionsState,
  filterOptionsRefetch,
  reportTrpcErrorWithoutToast,
} = vi.hoisted(() => ({
  routerReplace: vi.fn(),
  suggestNameMutateAsync: vi.fn(),
  updateBehavior: { nextError: null as Error | null },
  filterOptionsState: { isError: false },
  filterOptionsRefetch: vi.fn(),
  reportTrpcErrorWithoutToast: vi.fn(),
}));

vi.mock("next/router", () => ({
  useRouter: () => ({ replace: routerReplace, push: vi.fn() }),
}));

vi.mock("@/src/features/posthog-analytics/usePostHogClientCapture", () => ({
  usePostHogClientCapture: () => vi.fn(),
}));

vi.mock("@/src/features/organizations/hooks", () => ({
  useLangfuseCloudRegion: () => ({ isLangfuseCloud: true }),
}));

vi.mock("@/src/features/projects/hooks", () => ({
  useProject: () => ({ organization: { aiFeaturesEnabled: true } }),
}));

vi.mock("@/src/features/rbac/utils/checkProjectAccess", () => ({
  useHasProjectAccess: () => true,
}));

vi.mock("./MonitorMetricDefinition", () => ({
  MonitorMetricDefinition: () => null,
}));

vi.mock("./MonitorChartPreview", () => ({
  MonitorChartPreview: () => null,
}));

vi.mock("./MonitorAutomationsPanel", () => ({
  MonitorAutomationsPanel: () => null,
}));

vi.mock("@/src/features/tag/components/TagManager", () => ({
  default: () => null,
}));

vi.mock("@/src/utils/api", () => ({
  getTrpcErrorCode: (error: unknown) =>
    (error as { data?: { code?: string } } | undefined)?.data?.code,
  isNetworkConnectivityError: () => false,
  reportNonTrpcError: vi.fn(),
  reportTrpcErrorWithoutToast,
  api: {
    useUtils: () => ({
      monitors: { invalidate: vi.fn() },
    }),
    monitors: {
      suggestName: {
        useMutation: () => ({
          mutateAsync: suggestNameMutateAsync,
          isPending: false,
          error: null,
          reset: vi.fn(),
        }),
      },
      create: {
        useMutation: () => ({
          mutate: vi.fn(),
          isPending: false,
          error: null,
          reset: vi.fn(),
        }),
      },
      update: {
        useMutation: (options?: { onError?: (error: unknown) => void }) => {
          const [error, setError] = useState<Error | null>(null);
          return {
            error,
            isPending: false,
            reset: () => setError(null),
            mutate: () => {
              if (updateBehavior.nextError) {
                const err = updateBehavior.nextError;
                setError(err);
                options?.onError?.(err);
              }
            },
          };
        },
      },
      getFilterOptions: {
        useQuery: () => ({
          data: filterOptionsState.isError ? undefined : { tags: [] },
          isPending: false,
          isError: filterOptionsState.isError,
          isFetching: false,
          refetch: filterOptionsRefetch,
        }),
      },
    },
  },
}));

import { MonitorForm } from "./MonitorForm";

const monitorFixture: Monitor = {
  id: "mon-1",
  projectId: "project-1",
  view: "observations",
  filters: [],
  metric: { measure: "count", aggregation: "count" },
  window: "5m",
  thresholdOperator: MonitorThresholdOperatorSchema.enum.GT,
  alertThreshold: 10,
  warningThreshold: null,
  noData: { mode: MonitorNoDataModeSchema.enum.SUBSTITUTE_ZERO },
  renotify: { mode: "OFF" },
  notifyOnRecovery: true,
  name: "High latency",
  tags: [],
  triggerIds: ["trig-1"],
  status: MonitorStatusSchema.enum.ACTIVE,
  severity: MonitorSeveritySchema.enum.OK,
  severityChangedAt: null,
  alertedAt: null,
  alertedSeverity: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  createdBy: null,
  updatedBy: null,
  nextRunAt: new Date(),
  lastPublishedAt: null,
  lastClaimedAt: null,
  lastCompletedAt: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  updateBehavior.nextError = null;
  filterOptionsState.isError = false;
});

afterEach(cleanup);

describe("MonitorForm inline feedback", () => {
  it("shows helper text under the title field when AI title suggestion fails", async () => {
    suggestNameMutateAsync.mockRejectedValueOnce(new Error("AI unavailable"));

    render(<MonitorForm projectId="project-1" monitor={monitorFixture} />, {
      wrapper: LayerProvider,
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Regenerate title with AI" }),
    );

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Couldn't suggest a title. Enter one yourself.",
    );

    await act(async () => {
      fireEvent.change(screen.getByDisplayValue("High latency"), {
        target: { value: "Custom latency alert" },
      });
    });

    expect(
      screen.queryByText("Couldn't suggest a title. Enter one yourself."),
    ).toBeNull();
  });

  it("shows an inline FormError in plain words when saving an alert fails", async () => {
    const serverError = Object.assign(new Error("Internal server error"), {
      data: { code: "INTERNAL_SERVER_ERROR" },
    });
    updateBehavior.nextError = serverError;

    render(<MonitorForm projectId="project-1" monitor={monitorFixture} />, {
      wrapper: LayerProvider,
    });

    fireEvent.click(screen.getByRole("button", { name: "Save Alert" }));

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Couldn't save the alert. Try again.",
      ),
    );
    expect(reportTrpcErrorWithoutToast).toHaveBeenCalledWith(
      serverError,
      "monitors",
    );
  });

  it("shows InlineErrorState with Retry when loading existing tags fails", () => {
    filterOptionsState.isError = true;

    render(<MonitorForm projectId="project-1" monitor={monitorFixture} />, {
      wrapper: LayerProvider,
    });

    expect(screen.getByRole("status")).toHaveTextContent(
      "Couldn't load existing tags",
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(filterOptionsRefetch).toHaveBeenCalledTimes(1);
  });
});

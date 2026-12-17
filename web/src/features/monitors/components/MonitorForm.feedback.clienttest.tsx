import {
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
  updateMutate,
  createMutate,
  capturedMutationOptions,
} = vi.hoisted(() => ({
  routerReplace: vi.fn(),
  suggestNameMutateAsync: vi.fn(),
  updateMutate: vi.fn(),
  createMutate: vi.fn(),
  capturedMutationOptions: {} as Record<
    string,
    {
      onSuccess?: (data: unknown, variables: unknown) => void;
      onError?: (error: unknown) => void;
    }
  >,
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
  reportTrpcErrorWithoutToast: vi.fn(),
  api: {
    useUtils: () => ({
      monitors: { invalidate: vi.fn() },
    }),
    monitors: {
      suggestName: {
        useMutation: (options?: { onError?: (error: unknown) => void }) => {
          capturedMutationOptions.suggestName = options ?? {};
          return {
            mutateAsync: suggestNameMutateAsync,
            isPending: false,
          };
        },
      },
      create: {
        useMutation: (options?: {
          onSuccess?: (data: unknown, variables: unknown) => void;
          onError?: (error: unknown) => void;
        }) => {
          capturedMutationOptions.create = options ?? {};
          return { mutate: createMutate, isPending: false };
        },
      },
      update: {
        useMutation: (options?: {
          onSuccess?: (data: unknown, variables: unknown) => void;
          onError?: (error: unknown) => void;
        }) => {
          capturedMutationOptions.update = options ?? {};
          return { mutate: updateMutate, isPending: false };
        },
      },
      getFilterOptions: {
        useQuery: () => ({ data: { tags: [] }, isPending: false }),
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
  for (const key of Object.keys(capturedMutationOptions)) {
    delete capturedMutationOptions[key];
  }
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

    fireEvent.change(screen.getByDisplayValue("High latency"), {
      target: { value: "Custom latency alert" },
    });

    expect(
      screen.queryByText("Couldn't suggest a title. Enter one yourself."),
    ).toBeNull();
  });

  it("shows an inline FormError in plain words when saving an alert fails", async () => {
    updateMutate.mockImplementationOnce(() => {
      capturedMutationOptions.update?.onError?.(
        Object.assign(new Error("Internal server error"), {
          data: { code: "INTERNAL_SERVER_ERROR" },
        }),
      );
    });

    render(<MonitorForm projectId="project-1" monitor={monitorFixture} />, {
      wrapper: LayerProvider,
    });

    fireEvent.click(screen.getByRole("button", { name: "Save Alert" }));

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Couldn't save the alert. Try again.",
      ),
    );
  });
});

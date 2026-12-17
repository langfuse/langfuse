import { TRPCClientError } from "@trpc/client";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DashboardWidget } from "./DashboardWidget";

type WidgetQueryState = {
  isPending: boolean;
  isError: boolean;
  error: unknown;
  data: unknown;
  refetch: ReturnType<typeof vi.fn>;
};

const mocks = vi.hoisted(() => ({
  hasAccess: true,
  lastQueryOpts: null as Record<string, unknown> | null,
  widgetQueryState: {
    isPending: false,
    isError: false,
    error: null,
    data: null,
    refetch: vi.fn(),
  } as WidgetQueryState,
}));

vi.mock("@/src/features/rbac/utils/checkProjectAccess", () => ({
  useHasProjectAccess: () => mocks.hasAccess,
}));

vi.mock("@/src/utils/api", () => ({
  shouldRetryResourceQuery: vi.fn(() => false),
  api: {
    dashboardWidgets: {
      get: {
        useQuery: (_input: unknown, opts: Record<string, unknown>) => {
          mocks.lastQueryOpts = opts;
          return mocks.widgetQueryState;
        },
      },
    },
  },
}));

vi.mock("./WidgetChartCard", () => ({
  WidgetChartCard: ({
    title,
    content,
  }: {
    title: string;
    content?: {
      type: string;
      title?: string;
      message?: string;
      description?: string;
      actionLabel?: string;
      onConfirm?: () => void;
      onRetry?: () => void;
    };
  }) => (
    <div data-testid="widget-chart-card">
      <h3>{title}</h3>
      {content?.title ? <p>{content.title}</p> : null}
      {content?.description ? <p>{content.description}</p> : null}
      {content?.message ? <p>{content.message}</p> : null}
      {content?.actionLabel && content.onConfirm ? (
        <button type="button" onClick={content.onConfirm}>
          {content.actionLabel}
        </button>
      ) : null}
      {content?.onRetry ? (
        <button type="button" onClick={content.onRetry}>
          Retry
        </button>
      ) : null}
    </div>
  ),
}));

const baseProps = {
  projectId: "proj-1",
  dashboardId: "dash-1",
  chartSync: undefined,
  readPath: "v4" as const,
  placement: {
    id: "tile-1",
    widgetId: "deleted-widget",
    x: 0,
    y: 0,
    x_size: 4,
    y_size: 4,
    type: "widget" as const,
  },
  dateRange: undefined,
  filterState: [],
  onDeleteWidget: vi.fn(),
  dashboardOwner: "PROJECT" as const,
};

describe("DashboardWidget missing or failing widget queries", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.hasAccess = true;
    mocks.lastQueryOpts = null;
    mocks.widgetQueryState = {
      isPending: false,
      isError: false,
      error: null,
      data: null,
      refetch: vi.fn(),
    };
  });

  it("silences global toasts and offers Remove from dashboard for deleted widgets", () => {
    mocks.widgetQueryState = {
      isPending: false,
      isError: true,
      error: TRPCClientError.from({
        error: {
          code: -32004,
          message: "Widget not found",
          data: { code: "NOT_FOUND", httpStatus: 404 },
        },
      }),
      data: undefined,
      refetch: vi.fn(),
    };

    const onDeleteWidget = vi.fn();
    render(<DashboardWidget {...baseProps} onDeleteWidget={onDeleteWidget} />);

    expect(mocks.lastQueryOpts?.meta).toEqual({ silentAllErrors: true });
    expect(screen.getByText("Widget not found")).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: "Remove from dashboard" }),
    );
    expect(onDeleteWidget).toHaveBeenCalledWith("tile-1");
  });

  it("shows an inline retry action when loading a widget fails with 500", () => {
    const refetch = vi.fn();
    mocks.widgetQueryState = {
      isPending: false,
      isError: true,
      error: TRPCClientError.from({
        error: {
          code: -32603,
          message: "Internal Server Error",
          data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500 },
        },
      }),
      data: undefined,
      refetch,
    };

    render(<DashboardWidget {...baseProps} />);

    expect(mocks.lastQueryOpts?.meta).toEqual({ silentAllErrors: true });
    expect(screen.getByText("Couldn't load widget")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });
});

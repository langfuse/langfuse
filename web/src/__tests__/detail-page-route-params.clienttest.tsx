import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import type { Mock } from "vitest";
import { useRouter } from "next/router";
import { SessionProvider } from "next-auth/react";
import { createSession } from "@/src/__tests__/fixtures/session-factory";

const sessionView = vi.hoisted(() => ({
  isV4: false,
  sessionTimelineEnabled: false,
}));

vi.mock("@/src/features/feature-flags/hooks/useIsFeatureEnabled", () => ({
  default: (flag: string) =>
    flag === "sessionViewV2Timeline" && sessionView.sessionTimelineEnabled,
}));

vi.mock(
  "@/src/features/sessions/ConnectedSessionDetailPage/ConnectedSessionDetailPage",
  () => ({
    ConnectedSessionDetailPage: ({ sessionId }: { sessionId: string }) => (
      <div data-testid="unified-session-page">{sessionId}</div>
    ),
  }),
);

vi.mock("next/router", () => ({
  useRouter: vi.fn(),
}));

vi.mock("@/src/features/traces/TracePage", () => ({
  TracePage: ({ traceId }: { traceId: string }) => (
    <div data-testid="trace-page">{traceId}</div>
  ),
}));

vi.mock("@/src/features/sessions/SessionPages", () => ({
  SessionPage: ({ sessionId }: { sessionId: string }) => (
    <div data-testid="session-page">{sessionId}</div>
  ),
  SessionEventsPage: ({ sessionId }: { sessionId: string }) => (
    <div data-testid="session-events-page">{sessionId}</div>
  ),
}));

vi.mock("@/src/features/events/hooks/useReadPath", () => ({
  useReadPath: () => ({ isV4: sessionView.isV4, isResolved: true }),
}));

vi.mock("@/src/features/widgets/components/SavedWidgetEditor", () => ({
  SavedWidgetEditor: ({ projectId }: { projectId: string }) => (
    <div data-testid="widget-form">{projectId}</div>
  ),
}));

// Chart config calls this while the module loads. Keep it aligned with
// getWidgetMissingBucketValue: count, uniq, and sum fill empty buckets.
vi.mock("@/src/features/widgets/utils", () => ({
  getWidgetMissingBucketValue: (agg: string) =>
    agg === "count" || agg === "uniq" || agg === "sum" ? "zero" : "gap",
}));

vi.mock("@/src/features/dashboard/components/SelectDashboardDialog", () => ({
  SelectDashboardDialog: () => null,
}));

vi.mock("@/src/utils/api", () => ({
  api: {
    dashboardWidgets: {
      create: {
        useMutation: () => ({ mutate: vi.fn(), isPending: false }),
      },
    },
    dashboard: {
      allDashboards: {
        useQuery: () => ({ data: undefined, refetch: vi.fn() }),
      },
    },
  },
}));

vi.mock("@/src/features/posthog-analytics/usePostHogClientCapture", () => ({
  usePostHogClientCapture: () => vi.fn(),
}));

vi.mock("@/src/components/layouts/Page", () => ({
  default: ({ children }: { children: ReactNode }) => (
    <div data-testid="page">{children}</div>
  ),
}));

vi.mock(
  "@/src/features/annotation-queues/components/AnnotationQueuesItem",
  () => ({
    AnnotationQueuesItem: ({
      annotationQueueId,
    }: {
      annotationQueueId: string;
    }) => <div data-testid="annotation-queue-item">{annotationQueueId}</div>,
  }),
);

vi.mock("@/src/features/annotation-queues/pages/QueueItems", () => ({
  default: ({ queueId }: { queueId?: string }) => (
    <div data-testid="annotation-queue-items">{queueId ?? "mounted"}</div>
  ),
}));

vi.mock("@/src/features/datasets/components/DatasetRunsTable", () => ({
  DatasetRunsTable: ({
    projectId,
    datasetId,
  }: {
    projectId: string;
    datasetId: string;
  }) => (
    <div data-testid="dataset-runs-table">
      {projectId}:{datasetId}
    </div>
  ),
}));

vi.mock("@/src/features/experiments/components/table/ExperimentsTable", () => ({
  default: ({ projectId }: { projectId: string }) => (
    <div data-testid="experiments-table">{projectId}</div>
  ),
}));

import TracePageRoute from "@/src/pages/project/[projectId]/traces/[traceId]";
import SessionPageRoute from "@/src/features/sessions/SessionDetailPage";
import AnnotationQueueItemRoute from "@/src/pages/project/[projectId]/annotation-queues/[queueId]/items/[itemId]";
import AnnotationQueueItemsIndexRoute from "@/src/pages/project/[projectId]/annotation-queues/[queueId]/index";
import DatasetExperimentsRoute from "@/src/pages/project/[projectId]/datasets/[datasetId]/experiments/index";
import NewWidgetRoute from "@/src/pages/project/[projectId]/widgets/new";

function mockRouterQuery(query: Record<string, string | string[] | undefined>) {
  (useRouter as Mock).mockReturnValue({
    query,
    isReady: Object.keys(query).length > 0,
  });
}

function renderNewWidgetRoute() {
  const session = createSession({
    organizations: [
      { id: "org-1", role: "MEMBER", projects: [{ id: "p1", role: "ADMIN" }] },
    ],
  });
  return render(
    <SessionProvider session={session}>
      <NewWidgetRoute />
    </SessionProvider>,
  );
}

describe("detail page deep-link route params", () => {
  beforeEach(() => {
    sessionView.isV4 = false;
    sessionView.sessionTimelineEnabled = false;
  });

  test("trace detail does not mount the page while router.query is empty", () => {
    mockRouterQuery({});
    render(<TracePageRoute />);
    expect(screen.queryByTestId("trace-page")).toBeNull();
  });

  test("trace detail mounts once dynamic params are strings", () => {
    mockRouterQuery({ projectId: "p1", traceId: "t1" });
    render(<TracePageRoute />);
    expect(screen.getByTestId("trace-page")).toHaveTextContent("t1");
  });

  test("session detail does not mount the page while router.query is empty", () => {
    mockRouterQuery({});
    render(<SessionPageRoute />);
    expect(screen.queryByTestId("session-page")).toBeNull();
  });

  test("session detail mounts once dynamic params are strings", () => {
    mockRouterQuery({ projectId: "p1", sessionId: "s1" });
    render(<SessionPageRoute />);
    expect(screen.getByTestId("session-page")).toHaveTextContent("s1");
  });

  test("session deep links use the unified workspace when Session Timeline is on", () => {
    sessionView.isV4 = true;
    sessionView.sessionTimelineEnabled = true;
    mockRouterQuery({
      projectId: "p1",
      sessionId: "s1",
      traceView: "messages",
    });
    render(<SessionPageRoute />);
    expect(screen.getByTestId("unified-session-page")).toHaveTextContent("s1");
    expect(screen.queryByTestId("session-events-page")).toBeNull();
  });

  test("session deep links retain the events page when Session Timeline is off", () => {
    sessionView.isV4 = true;
    mockRouterQuery({ projectId: "p1", sessionId: "s1" });
    render(<SessionPageRoute />);
    expect(screen.getByTestId("session-events-page")).toHaveTextContent("s1");
    expect(screen.queryByTestId("unified-session-page")).toBeNull();
  });

  test("legacy sessions retain their page when Session Timeline is on", () => {
    sessionView.sessionTimelineEnabled = true;
    mockRouterQuery({ projectId: "p1", sessionId: "s1" });
    render(<SessionPageRoute />);
    expect(screen.getByTestId("session-page")).toHaveTextContent("s1");
    expect(screen.queryByTestId("unified-session-page")).toBeNull();
  });

  test("session detail waits inline, without the full-screen branded overlay", () => {
    mockRouterQuery({});
    const { container } = render(<SessionPageRoute />);
    /** A spinner renders, so the negative assertions below cannot pass vacuously. */
    expect(container.querySelector("svg")).not.toBeNull();
    /** The branded auth screen is the only pending state with a heading, and the
     * only one that paints over the navigation shell. */
    expect(screen.queryByRole("heading")).toBeNull();
    expect(container.querySelector(".fixed.inset-0")).toBeNull();
  });

  test("annotation queue item does not mount while router.query is empty", () => {
    mockRouterQuery({});
    render(<AnnotationQueueItemRoute />);
    expect(screen.queryByTestId("annotation-queue-item")).toBeNull();
  });

  test("annotation queue item mounts once dynamic params are strings", () => {
    mockRouterQuery({ projectId: "p1", queueId: "q1", itemId: "i1" });
    render(<AnnotationQueueItemRoute />);
    expect(screen.getByTestId("annotation-queue-item")).toHaveTextContent("q1");
  });

  test("annotation queue items page does not mount while router.query is empty", () => {
    mockRouterQuery({});
    render(<AnnotationQueueItemsIndexRoute />);
    expect(screen.queryByTestId("annotation-queue-items")).toBeNull();
  });

  test("annotation queue items page mounts once dynamic params are strings", () => {
    mockRouterQuery({ projectId: "p1", queueId: "q1" });
    render(<AnnotationQueueItemsIndexRoute />);
    expect(screen.getByTestId("annotation-queue-items")).toHaveTextContent(
      "q1",
    );
  });

  test("dataset experiments does not mount the runs table while router.query is empty", () => {
    mockRouterQuery({});
    render(<DatasetExperimentsRoute />);
    expect(screen.queryByTestId("dataset-runs-table")).toBeNull();
    expect(screen.queryByTestId("experiments-table")).toBeNull();
  });

  test("new widget does not mount the form while router.query is empty", () => {
    mockRouterQuery({});
    renderNewWidgetRoute();
    expect(screen.queryByTestId("widget-form")).toBeNull();
  });

  test("new widget mounts the form once projectId is a string", () => {
    mockRouterQuery({ projectId: "p1" });
    renderNewWidgetRoute();
    expect(screen.getByTestId("widget-form")).toHaveTextContent("p1");
  });

  test("new widget does not mount the form when projectId is a duplicate query array", () => {
    mockRouterQuery({ projectId: ["p1", "p1"] });
    renderNewWidgetRoute();
    expect(screen.queryByTestId("widget-form")).toBeNull();
  });
});

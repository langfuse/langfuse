import { expect, fn, userEvent, within } from "storybook/test";
import { format, setHours, startOfDay, subDays } from "date-fns";
import preview from "../../../.storybook/preview";
import { TopicRunHistoryList } from "./TopicRunHistoryList";
import { type TopicRunWithCost as Run } from "./topic-run-labels";

type Counts = Partial<Run["facets"][number]["counts"]>;

const facetRefs = [
  { facetId: "intent", version: 1 },
  { facetId: "sentiment", version: 1 },
  { facetId: "outcome", version: 2 },
];

const hoursAgo = (hours: number) =>
  new Date(Date.now() - hours * 3_600_000).toISOString();
const atDaysAgo = (days: number, hour: number) =>
  setHours(subDays(startOfDay(new Date()), days), hour).toISOString();
const dayLabel = (days: number) => {
  const date = subDays(startOfDay(new Date()), days);
  return format(
    date,
    date.getFullYear() === new Date().getFullYear() ? "MMM d" : "MMM d, yyyy",
  );
};

function facetProgress(
  facetId: string,
  version: number,
  counts: Counts,
  error: string | null = null,
): Run["facets"][number] {
  const requested = counts.requested ?? 500;
  return {
    facetId,
    facetVersion: version,
    outcome: error ? "failed" : "published",
    runId: `run-${facetId}`,
    error,
    counts: {
      requested,
      complete: requested,
      nonApplicable: 0,
      insufficientInput: 0,
      failed: 0,
      assigned: requested - 20,
      outlier: 20,
      ...counts,
    },
  };
}

function summarizedSnapshot(
  id: string,
  status: Run["status"],
  createdAt: string,
  estimatedCost: number | null,
  counts: Counts = {},
  error: string | null = null,
): Run {
  return {
    id,
    projectId: "project",
    status,
    phase: status === "running" ? "summarizing" : status,
    createdAt,
    updatedAt: createdAt,
    error,
    costBreakdown: {
      summaries: estimatedCost,
      naming: null,
    },
    facets: facetRefs.map(({ facetId, version }) =>
      facetProgress(facetId, version, counts),
    ),
    input: {
      operation: "update",
      projectId: "project",
      requestId: `request-${id}`,
      facets: facetRefs,
      embeddingConfig: { embeddingDimensions: 1024 },
      timeRange: {
        from: new Date("2026-09-23T00:00:00Z"),
        to: new Date("2026-10-23T00:00:00Z"),
      },
      exploratory: false,
      analysis: {
        label: "Support",
        filter: [],
        seed: "seed",
        summarize: { limit: 2_000, selection: "latest" },
      },
    },
  };
}

function groupedSnapshot(
  id: string,
  status: Run["status"],
  createdAt: string,
  error: string | null = null,
) {
  return {
    id,
    projectId: "project",
    status,
    phase: status === "queued" ? "queued" : "clustering",
    createdAt,
    updatedAt: createdAt,
    error,
    costBreakdown: { summaries: null, naming: null },
    facets: facetRefs
      .slice(0, 2)
      .map(({ facetId, version }) =>
        facetProgress(facetId, version, { requested: 1_200 }),
      ),
    input: {
      operation: "update",
      projectId: "project",
      requestId: `request-${id}`,
      facets: facetRefs.slice(0, 2),
      embeddingConfig: { embeddingDimensions: 1024 },
      timeRange: {
        from: new Date("2026-09-23T00:00:00Z"),
        to: new Date("2026-10-23T00:00:00Z"),
      },
      exploratory: false,
      analysis: { label: "Weekly review", filter: [], seed: "seed" },
    },
  } satisfies Run;
}

// A snapshot that summarizes before it groups shows a progress bar while running.
function summarizingSnapshot(id: string, createdAt: string): Run {
  const run = groupedSnapshot(id, "running", createdAt);
  return {
    ...run,
    phase: "summarizing",
    costBreakdown: {
      summaries: 0.31,
      naming: 0,
    },
    input: {
      ...run.input,
      analysis: {
        label: "Checkout",
        filter: [],
        seed: "seed",
        summarize: { limit: 500, selection: "latest" },
      },
    },
    facets: run.facets.map((facet) => ({
      ...facet,
      outcome: "pending",
      counts: { ...facet.counts, requested: 1_280, complete: 640 },
    })),
  };
}

const runs: Run[] = [
  summarizingSnapshot("run-9", hoursAgo(0.4)),
  {
    ...summarizingSnapshot("run-8", hoursAgo(0.3)),
    status: "queued",
    phase: "queued",
    facets: [],
    costBreakdown: {
      summaries: null,
      naming: null,
    },
  },
  summarizedSnapshot("run-7", "completed", hoursAgo(17), 4.2, {
    requested: 1_412,
  }),
  summarizedSnapshot("run-6", "completed_with_errors", hoursAgo(46), 3.95, {
    requested: 1_330,
    complete: 1_318,
    failed: 12,
  }),
  groupedSnapshot(
    "run-5",
    "failed",
    hoursAgo(67),
    "Embedding model returned 429.",
  ),
  summarizedSnapshot("run-4", "completed", hoursAgo(97), 0, { requested: 326 }),
  groupedSnapshot("run-3", "completed", hoursAgo(98)),
  summarizedSnapshot("run-2", "completed", hoursAgo(118), 3.3, {
    requested: 1_105,
  }),
  summarizedSnapshot("run-1", "completed", hoursAgo(148), 2.9, {
    requested: 980,
  }),
  groupedSnapshot("run-0", "completed", hoursAgo(152)),
];

const meta = preview.meta({
  component: TopicRunHistoryList,
  args: {
    onOpen: fn(),
    onRetry: fn(),
  },
});

export const Default = meta.story({
  args: { executions: runs },
});

export const Empty = meta.story({
  args: { executions: [] },
});

export const LoadError = meta.story({
  args: {
    executions: [],
    errorMessage: "Request timed out.",
  },
});

export const PinsRunningAndGroupsByDay = meta.story({
  name: "(Test) Pins the running run and groups past runs by day",
  args: {
    executions: [
      {
        ...groupedSnapshot("grouped-done", "completed", atDaysAgo(4, 10)),
        costBreakdown: { summaries: null, naming: 0 },
      },
      summarizingSnapshot("snapshot-running", atDaysAgo(0, 9)),
      summarizedSnapshot("summarized-done", "completed", atDaysAgo(1, 10), 0, {
        requested: 1_412,
      }),
      summarizedSnapshot(
        "summarized-issues",
        "completed_with_errors",
        atDaysAgo(2, 10),
        null,
        { requested: 1_330, complete: 1_318, failed: 12 },
      ),
      groupedSnapshot(
        "grouped-failed",
        "failed",
        atDaysAgo(3, 10),
        "Embedding model returned 429.",
      ),
    ],
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const active = canvas.getByRole("status");
    await expect(active).toHaveTextContent("Snapshot · Checkout");
    await expect(active).toHaveTextContent("640 / 1,280");
    await expect(active).toHaveTextContent("Estimated cost:");
    await expect(active).toHaveTextContent("~$0.31");
    await expect(
      within(active).getByRole("img", { name: "Running" }),
    ).toBeVisible();

    await expect(
      canvas.getAllByRole("heading", { level: 3 }).map((h) => h.textContent),
    ).toEqual(["Yesterday", dayLabel(2), dayLabel(3), dayLabel(4)]);

    await userEvent.click(
      within(active).getByRole("button", { name: /Snapshot · Checkout/ }),
    );
    await expect(args.onOpen).toHaveBeenCalledWith("snapshot-running");

    const rows = canvas
      .getAllByRole("button")
      .filter((row) => !active.contains(row));
    await expect(rows[0]).toHaveTextContent("Estimated cost: ~$0.00");
    await expect(rows[1]).toHaveTextContent("Estimated cost: Unavailable");
    await expect(rows[1]).toHaveTextContent("12 traces failed");
    await expect(rows[2]).toHaveTextContent("Estimated cost: Unavailable");
    await expect(rows[2]).toHaveTextContent("Embedding model returned 429.");
    await expect(rows[3]).toHaveTextContent("Estimated cost: ~$0.00");
    await expect(within(rows[1]).getByText("Done with issues")).toBeVisible();
    await expect(within(rows[2]).getByText("Failed")).toBeVisible();

    await userEvent.click(rows[1]);
    await expect(args.onOpen).toHaveBeenCalledWith("summarized-issues");
  },
});

export const ShowsRefetchErrorAboveRuns = meta.story({
  name: "(Test) A refetch error shows above the cached runs",
  args: {
    executions: runs.slice(1, 3),
    errorMessage: "Request timed out.",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("alert")).toHaveTextContent(
      "Request timed out.",
    );
    await expect(canvas.getAllByRole("button")).toHaveLength(2);
    await expect(
      canvas.getByRole("button", { name: /Snapshot · Checkout.*Queued/ }),
    ).toHaveTextContent("Estimated cost: Unavailable");
  },
});

export const RetriesAfterLoadError = meta.story({
  name: "(Test) Load error offers a retry",
  args: {
    executions: [],
    errorMessage: "Request timed out.",
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByText("Couldn’t load snapshot history"),
    ).toBeVisible();
    await expect(canvas.getByText("Request timed out.")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await expect(args.onRetry).toHaveBeenCalledOnce();
  },
});

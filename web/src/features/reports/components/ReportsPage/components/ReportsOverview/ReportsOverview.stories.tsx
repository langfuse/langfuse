import { useState } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import preview from "../../../../../../../.storybook/preview";
import {
  DEFAULT_REPORTS_ORDER_BY,
  ReportsOverview,
  type ReportsOverviewViewMode,
} from "./ReportsOverview";
import { type ReportOverviewItem } from "./components/ReportCardGrid/ReportCardGrid";
import { type ReportSortOrder } from "./fns/sortReports";

const meta = preview.meta({
  component: ReportsOverview,
  parameters: { layout: "fullscreen" },
  decorators: [
    (Story) => (
      <div className="flex h-screen flex-col">
        <Story />
      </div>
    ),
  ],
});

const SAMPLE_REPORTS: ReportOverviewItem[] = [
  {
    id: "report-latency",
    title: "EU production latency regression",
    visibility: "PROJECT",
    ownerId: "user-1",
    owner: {
      id: "user-1",
      name: "Ada Lovelace",
      email: "ada@langfuse.com",
      image: null,
    },
    createdAt: new Date("2026-12-18T10:00:00Z"),
    updatedAt: new Date("2026-12-21T12:30:00Z"),
    preview: {
      headings: ["EU production latency regression", "Reranker rollout impact"],
      excerpt:
        "Production p95 latency rose 34% after the document reranker rollout on EU traffic. Switching batch size from 32 to 16 recovered tail latency.",
      includesChart: true,
      includesTable: true,
      documentCount: 4,
      layoutKind: "inbox",
    },
  },
  {
    id: "report-refunds",
    title: "Weekly support quality review",
    visibility: "PRIVATE",
    ownerId: "user-1",
    owner: {
      id: "user-1",
      name: "Ada Lovelace",
      email: "ada@langfuse.com",
      image: null,
    },
    createdAt: new Date("2026-12-15T09:15:00Z"),
    updatedAt: new Date("2026-12-20T16:45:00Z"),
    preview: {
      headings: ["Executive summary"],
      excerpt:
        "Refund escalation accuracy improved from 88% to 94% after updating the returns policy retrieval prompt.",
      includesChart: true,
      includesTable: false,
      documentCount: 1,
      layoutKind: "default",
    },
  },
  {
    id: "report-evals",
    title: "Hallucination audit — December",
    visibility: "PROJECT",
    ownerId: "user-2",
    owner: {
      id: "user-2",
      name: "Grace Hopper",
      email: "grace@langfuse.com",
      image: null,
    },
    createdAt: new Date("2026-12-10T14:00:00Z"),
    updatedAt: new Date("2026-12-19T11:20:00Z"),
    preview: {
      headings: ["Flagged traces"],
      excerpt:
        "Reviewed 18 high-severity traces flagged by the groundedness judge. Most failures occurred when context chunks were truncated.",
      includesChart: false,
      includesTable: true,
      documentCount: 2,
      layoutKind: "inbox",
    },
  },
  {
    id: "report-draft",
    title: "Q4 cost breakdown draft",
    visibility: "PRIVATE",
    ownerId: "user-1",
    owner: null,
    createdAt: new Date("2026-12-05T08:00:00Z"),
    updatedAt: new Date("2026-12-05T08:00:00Z"),
    preview: {
      headings: [],
      excerpt: null,
      includesChart: false,
      includesTable: false,
      documentCount: 1,
      layoutKind: "default",
    },
  },
];

const getReportHref = (reportId: string) =>
  `/project/project-1/reports/${reportId}`;

const baseArgs = {
  searchQuery: "",
  onSearchQueryChange: fn(),
  orderBy: DEFAULT_REPORTS_ORDER_BY,
  onOrderByChange: fn(),
  onViewModeChange: fn(),
  getReportHref,
  currentUserId: "user-1",
  deleteDisabled: undefined,
  onRequestDelete: fn(),
  haloCta: { status: "ready" as const, onPrefill: fn() },
};

export const CardsView = meta.story({
  args: {
    ...baseArgs,
    reports: { status: "success", data: SAMPLE_REPORTS },
    viewMode: "cards",
  },
});

export const TableView = meta.story({
  args: {
    ...baseArgs,
    reports: { status: "success", data: SAMPLE_REPORTS },
    viewMode: "table",
  },
});

export const Empty = meta.story({
  args: {
    ...baseArgs,
    reports: { status: "success", data: [] },
    viewMode: "cards",
  },
});

export const NoMatchingReports = meta.story({
  args: {
    ...baseArgs,
    reports: { status: "success", data: SAMPLE_REPORTS },
    searchQuery: "nonexistent report",
    viewMode: "cards",
  },
});

export const EmptyHaloUnavailable = meta.story({
  args: {
    ...baseArgs,
    reports: { status: "success", data: [] },
    viewMode: "cards",
    haloCta: {
      status: "unavailable",
      reason: "Halo is unavailable in this project.",
    },
  },
});

export const LoadingCards = meta.story({
  args: {
    ...baseArgs,
    reports: { status: "loading" },
    viewMode: "cards",
  },
});

export const ErrorState = meta.story({
  args: {
    ...baseArgs,
    reports: { status: "error", error: "Failed to fetch reports." },
    viewMode: "cards",
  },
});

export const SwitchSearchSortAndDeleteTest = meta.story({
  name: "(Test) Search, shared sort across views, and card actions",
  render: function RenderInteractiveOverview() {
    const [viewMode, setViewMode] = useState<ReportsOverviewViewMode>("cards");
    const [searchQuery, setSearchQuery] = useState("");
    const [orderBy, setOrderBy] = useState<ReportSortOrder>(
      DEFAULT_REPORTS_ORDER_BY,
    );
    const [deletedTitle, setDeletedTitle] = useState<string | null>(null);

    return (
      <div className="flex h-screen flex-col">
        {deletedTitle ? (
          <output data-testid="delete-target">{deletedTitle}</output>
        ) : null}
        <ReportsOverview
          reports={{ status: "success", data: SAMPLE_REPORTS }}
          viewMode={viewMode}
          onViewModeChange={setViewMode}
          searchQuery={searchQuery}
          onSearchQueryChange={setSearchQuery}
          orderBy={orderBy}
          onOrderByChange={setOrderBy}
          getReportHref={getReportHref}
          currentUserId="user-1"
          deleteDisabled={undefined}
          onRequestDelete={(target) => setDeletedTitle(target.title)}
          haloCta={{ status: "ready", onPrefill: fn() }}
        />
      </div>
    );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    // Starts in Cards view without a "New report" toolbar button.
    const previewExcerpt = canvas.getByText(/Production p95 latency rose 34%/);
    await expect(previewExcerpt).toBeVisible();
    await expect(
      canvas.queryByRole("button", { name: "New report" }),
    ).not.toBeInTheDocument();

    // Clicking anywhere on the card thumbnail hits the stretched card link.
    const excerptRect = previewExcerpt.getBoundingClientRect();
    const hitTarget = document.elementFromPoint(
      excerptRect.left + excerptRect.width / 2,
      excerptRect.top + excerptRect.height / 2,
    );
    await expect(hitTarget?.closest("a")).toHaveAttribute(
      "href",
      "/project/project-1/reports/report-latency",
    );

    // Open card actions menu and click Delete on an owned report.
    const actionsButton = canvas.getByRole("button", {
      name: "Actions for EU production latency regression",
    });
    await userEvent.click(actionsButton);

    const body = within(document.body);
    const deleteItem = await body.findByRole("menuitem", { name: "Delete" });
    await userEvent.click(deleteItem);

    await waitFor(async () => {
      await expect(canvas.getByTestId("delete-target")).toHaveTextContent(
        "EU production latency regression",
      );
    });

    // Sort by Title (Z-A) from the toolbar and verify order carries into Table view.
    const sortButton = canvas.getByRole("combobox", { name: "Sort reports" });
    await userEvent.click(sortButton);
    const titleDescOption = await body.findByRole("option", {
      name: "Title (Z–A)",
    });
    await userEvent.click(titleDescOption);

    const cardLinks = canvas.getAllByRole("link");
    await expect(cardLinks[0]).toHaveTextContent(
      "Weekly support quality review",
    );

    await userEvent.click(canvas.getByRole("tab", { name: "Table" }));
    await expect(
      await canvas.findByRole("columnheader", { name: /Last edited/ }),
    ).toBeVisible();
    const tableLinks = canvas.getAllByRole("link");
    await expect(tableLinks[0]).toHaveTextContent(
      "Weekly support quality review",
    );

    // Search filters reports across views and shows no-results state with Clear search.
    const searchInput = canvas.getByRole("searchbox", {
      name: "Search reports",
    });
    await userEvent.type(searchInput, "Hallucination");
    await waitFor(async () => {
      await expect(canvas.getAllByRole("link")).toHaveLength(1);
    });
    await expect(canvas.getAllByRole("link")[0]).toHaveTextContent(
      "Hallucination audit — December",
    );

    await userEvent.click(canvas.getByRole("tab", { name: "Cards" }));
    await expect(
      await canvas.findByText(/Reviewed 18 high-severity traces/),
    ).toBeVisible();

    await userEvent.clear(searchInput);
    await userEvent.type(searchInput, "nonexistent-report-xyz");
    await expect(
      await canvas.findByText("No reports match your search."),
    ).toBeVisible();

    await userEvent.click(canvas.getByText("Clear search"));
    await waitFor(async () => {
      await expect(canvas.getAllByRole("link")).toHaveLength(4);
    });
  },
});

export const EmptyStatePrefillsHaloTest = meta.story({
  name: "(Test) Empty state CTA prefills a report prompt into Halo",
  args: {
    ...baseArgs,
    reports: { status: "success", data: [] },
    viewMode: "cards",
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);

    await expect(
      canvas.getByRole("heading", {
        name: "No reports yet",
      }),
    ).toBeVisible();

    const ctaButton = canvas.getByRole("button", {
      name: "Create report with Halo",
    });
    await userEvent.click(ctaButton);

    if (args.haloCta.status !== "ready") {
      throw new Error("Expected Halo CTA to be ready in test story");
    }
    await expect(args.haloCta.onPrefill).toHaveBeenCalledWith(
      expect.stringContaining("Create a report summarizing"),
    );
  },
});

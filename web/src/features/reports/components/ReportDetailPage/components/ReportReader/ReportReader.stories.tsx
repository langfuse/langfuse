import { useState } from "react";
import { ReportBlock as ReportBlockView } from "./components/ReportBlock/ReportBlock";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import preview from "../../../../../../../.storybook/preview";
import { type ReportBlock } from "@/src/features/reports/schema";
import { type ReportCtaConfig } from "./components/ReportDocument/components/ReportCtaBanner/ReportCtaBanner";
import { ReportReader } from "./ReportReader";

const meta = preview.meta({
  component: ReportReader,
  parameters: { layout: "fullscreen" },
});

const defaultStoryCta: ReportCtaConfig = {
  halo: { status: "ready", onPrefill: fn() },
  codingAgent: { rememberedTool: "cursor", onOpenIn: fn() },
};

const issueRows = [
  [
    "SUP-184 · Slow answers after policy lookup rollout",
    "Mitigated",
    "P1",
    "Answer quality",
    "32",
  ],
  [
    "SUP-191 · Duplicate refund confirmations",
    "In progress",
    "P2",
    "Refunds",
    "14",
  ],
  ["SUP-197 · Outdated EEA returns window", "In review", "P2", "Returns", "19"],
  [
    "SUP-203 · Escalation loses the previous order",
    "Open",
    "P3",
    "Escalations",
    "8",
  ],
] as const;

const onPeekEntity = fn();

export const IssueTracker = meta.story({
  render: () => {
    const chart = {
      schema: "chart@1",
      id: "incident-latency",
      props: {
        config: {
          title: "Production answer latency · hourly p95 (ms)",
          description: "",
          queries: [
            {
              id: "a",
              label: "Latency",
              view: "observations",
              dimensions: [],
              filters: [],
              metrics: [
                { id: "latency", measure: "latency", aggregation: "p95" },
              ],
            },
          ],
          display: { chartType: "LINE_TIME_SERIES" },
        },
        timeRange: {
          fromTimestamp: "2026-11-18T09:00:00Z",
          toTimestamp: "2026-11-18T16:00:00Z",
        },
      },
    } satisfies ReportBlock;
    const paragraph = (text: string) => ({
      type: "paragraph" as const,
      content: [{ type: "text" as const, text }],
    });
    const findings = (
      id: string,
      title: string,
      items: string[],
    ): Extract<ReportBlock, { schema: "text@1" }> => ({
      id,
      schema: "text@1" as const,
      props: {},
      content: [
        {
          type: "heading" as const,
          attrs: { level: 3 as const },
          content: paragraph(title).content,
        },
        {
          type: "bullet_list" as const,
          content: items.map((item) => ({
            type: "list_item" as const,
            content: [paragraph(item)],
          })),
        },
      ],
    });
    const link = (href: string, label = href) => ({
      type: "text" as const,
      text: label,
      marks: [{ type: "link" as const, attrs: { href } }],
    });
    const issueBlocks = [
      {
        id: "slow-answer-report",
        schema: "text@1",
        props: {},
        content: [
          {
            type: "paragraph" as const,
            content: [
              {
                type: "text" as const,
                text: "Customers waited several seconds for their first answer or saw the chat time out. During the 18 Nov rollout, 118 of 326 production requests exceeded 2.5 s, including 19 timeouts in ",
              },
              link("/project/project-1/traces/trace-slow-01"),
              { type: "text" as const, text: " during " },
              link(
                "/project/project-1/traces/trace-slow-01?observation=obs-policy-01",
              ),
              { type: "text" as const, text: " across session " },
              link("/project/project-1/sessions/sess-eu-8841"),
              {
                type: "text" as const,
                text: ". The impact was concentrated in refund and returns questions served by ",
              },
              link("/project/project-1/prompts/support%2Frefund-v2"),
              { type: "text" as const, text: " using " },
              link("/project/project-1/skills/refund-triage"),
              { type: "text" as const, text: " — see also " },
              link("doc:issue-1"),
              { type: "text" as const, text: "." },
            ],
          },
        ],
      },
      chart,
      {
        id: "slow-answer-findings",
        schema: "row@1",
        props: {
          children: [
            findings("evidence", "Evidence", [
              "The 09:00 UTC bucket reached 4.8 s p95; the preceding hour was 1.22 s.",
              "Retries spiked on policy lookups after release 2.17.3. Model response time stayed flat.",
              "Rolling back the lookup client restored latency without changing the model or prompt.",
            ]),
            findings("acceptance", "Before we close", [
              "Cap the combined policy lookup and retry budget at 850 ms.",
              "Exercise a deliberately slow policy backend in the canary.",
              "Hold p95 below 2.5 s and see no retry burst during a 30-minute production canary.",
            ]),
          ],
        },
      },
    ] satisfies ReportBlock[];
    const documents = issueRows.map(
      ([title, Status, Priority, Area, Traces], index) => ({
        documentId: index === 0 ? "main" : `issue-${index}`,
        title,
        properties: { Status, Priority, Area, Traces },
      }),
    );
    return (
      <ReportReader
        reportPath="/project/project-1/reports/support-issues"
        share={{
          mode: "owner",
          visibility: "PROJECT",
          canShare: true,
          isPending: false,
          onShare: async () => {},
          onUnshare: async () => {},
        }}
        cta={defaultStoryCta}
        linkContext={{
          projectId: "project-1",
          reportId: "support-issues",
        }}
        resolvedEntities={{
          traces: { "trace-slow-01": "support-refund-chat" },
          observations: {
            "obs-policy-01": { name: "policy_lookup", type: "TOOL" },
          },
          skills: { "refund-triage": "Refund Triage" },
        }}
        onPeekEntity={onPeekEntity}
        state={{
          type: "ready",
          history: [
            {
              number: 2,
              editedAt: new Date("2026-12-02T12:00:00Z"),
              documentIds: documents.map(({ documentId }) => documentId),
            },
            {
              number: 1,
              editedAt: new Date("2026-12-01T11:00:00Z"),
              documentIds: ["main"],
            },
          ],
          report: {
            title: "Support issue tracker",
            visibility: "PROJECT",
            number: 2,
            layout: {
              kind: "inbox",
              documents: documents.map(({ documentId }) => documentId),
              propertyDisplay: [
                {
                  key: "Status",
                  label: "Status",
                  options: [
                    { value: "Mitigated", tone: "success" },
                    { value: "In progress", tone: "info" },
                    { value: "In review", tone: "warning" },
                    { value: "Open", tone: "neutral" },
                  ],
                },
                {
                  key: "Priority",
                  label: "Priority",
                  inboxAlign: "end",
                  options: [
                    { value: "P1", tone: "danger" },
                    { value: "P2", tone: "warning" },
                    { value: "P3", tone: "neutral" },
                  ],
                },
                { key: "Area", label: "Area" },
                { key: "Traces", label: "Traces" },
              ],
            },
            documents,
          },
          document: {
            id: "main",
            title: issueRows[0][0],
            jsonl: issueBlocks.map((block) => JSON.stringify(block)).join("\n"),
          },
        }}
        exportActions={{
          status: "idle",
          onDownloadPdf: () => {},
          onDownloadMarkdown: () => {},
          onCopyMarkdown: () => {},
        }}
        deleteAction={{ onDelete: () => {} }}
        renderBlock={(block) =>
          block.schema === "table@1" && !("source" in block.props) ? (
            <ReportBlockView
              kind="table"
              state={{ ...block.props, type: "ready" }}
            />
          ) : (
            block.schema === "chart@1" && (
              <ReportBlockView
                kind="chart"
                block={block}
                state={{
                  type: "ready",
                  rows: [
                    [1220, 4800, 1460, 1280, 1210, 1150, 1190].map(
                      (value, index) => ({
                        time_dimension: `2026-11-18T${String(9 + index).padStart(2, "0")}:00:00Z`,
                        p95_latency: value,
                      }),
                    ),
                  ],
                }}
              />
            )
          )
        }
      />
    );
  },
});

const toolLoopReport = [
  {
    id: "investigation",
    schema: "text@1",
    props: {},
    content: [
      {
        type: "paragraph",
        content: [
          {
            type: "text",
            text: "The order assistant hit its turn limit without answering customers whose order IDs could not be found. In the affected traces, the assistant repeatedly called lookup_order with the same ID.",
          },
        ],
      },
      {
        type: "heading",
        attrs: { level: 3 },
        content: [{ type: "text", text: "Evidence" }],
      },
      {
        type: "paragraph",
        content: [
          {
            type: "text",
            text: "Each call completed and returned not_found. The next assistant turn used the same order ID. A replay with a valid order ID completed after one call, and a replay with an actual timeout stopped after the configured retry.",
          },
        ],
      },
      {
        type: "heading",
        attrs: { level: 3 },
        content: [{ type: "text", text: "Root cause" }],
      },
      {
        type: "paragraph",
        content: [
          {
            type: "text",
            text: "The tool adapter mapped not_found to the same retryable result as a timeout. The agent treated a completed lookup as a transient failure and retried an input that could not succeed.",
          },
        ],
      },
      {
        type: "heading",
        attrs: { level: 3 },
        content: [{ type: "text", text: "Fix and verify" }],
      },
      {
        type: "paragraph",
        content: [
          {
            type: "text",
            text: "The adapter now returns not_found as a terminal result, and the assistant asks the customer to confirm the order ID. We replayed three cases before and after the change: missing order (07:00 UTC), valid order (08:00 UTC), and timeout (09:00 UTC). The missing-order case dropped from eight calls to one, the valid order still resolved in one call, and the timeout still retried once.",
          },
        ],
      },
    ],
  },
  ...[
    { id: "before-fix", title: "Before fix · lookup calls per replay" },
    { id: "after-fix", title: "After fix · lookup calls per replay" },
  ].map(({ id, title }): ReportBlock => ({
    id,
    schema: "chart@1",
    props: {
      config: {
        title,
        description: "",
        queries: [
          {
            id: "a",
            label: "Calls",
            view: "observations",
            dimensions: [],
            filters: [],
            metrics: [{ id: "count", measure: "count", aggregation: "count" }],
          },
        ],
        display: { chartType: "BAR_TIME_SERIES" },
      },
      timeRange: {
        fromTimestamp: "2026-12-01T07:00:00Z",
        toTimestamp: "2026-12-01T10:00:00Z",
      },
    },
  })),
] satisfies ReportBlock[];

export const ToolLoopRootCause = meta.story({
  render: () => (
    <ReportReader
      reportPath="/project/project-1/reports/tool-loop-root-cause"
      share={null}
      cta={defaultStoryCta}
      state={{
        type: "ready",
        history: [
          {
            number: 1,
            editedAt: new Date("2026-12-01T10:00:00Z"),
            documentIds: ["main"],
          },
        ],
        report: {
          title: "Tool loop investigation",
          visibility: "PRIVATE",
          number: 1,
          layout: { kind: "default" },
          documents: [],
        },
        document: {
          id: "main",
          title: "Why the order assistant kept calling lookup_order",
          jsonl: toolLoopReport
            .map((block) => JSON.stringify(block))
            .join("\n"),
        },
      }}
      exportActions={{
        status: "idle",
        onDownloadPdf: () => {},
        onDownloadMarkdown: () => {},
        onCopyMarkdown: () => {},
      }}
      deleteAction={{ onDelete: () => {} }}
      renderBlock={(block) =>
        block.schema === "table@1" && !("source" in block.props) ? (
          <ReportBlockView
            kind="table"
            state={{ ...block.props, type: "ready" }}
          />
        ) : (
          block.schema === "chart@1" && (
            <ReportBlockView
              kind="chart"
              block={block}
              state={{
                type: "ready",
                rows: [
                  (block.id === "before-fix" ? [8, 1, 2] : [1, 1, 2]).map(
                    (count, index) => ({
                      time_dimension: `2026-12-01T0${7 + index}:00:00Z`,
                      count_count: count,
                    }),
                  ),
                ],
              }}
            />
          )
        )
      }
    />
  ),
});

export const LongTextTable = meta.story({
  render: () => {
    const blocks = [
      {
        id: "intro",
        schema: "text@1",
        props: {},
        content: [
          {
            type: "paragraph",
            content: [
              {
                type: "text",
                text: "Error rates over the 30-day window, with the main cause and a suggested fix. Most errors are schema friction the server could absorb itself.",
              },
            ],
          },
        ],
      },
      {
        id: "tool-reliability-table",
        schema: "table@1",
        props: {
          columns: ["Tool", "Error rate", "Main cause", "Fix"],
          rows: [
            {
              id: "row-1",
              cells: [
                "listObservations",
                "8.3% (255)",
                "Name-like columns need 'any of' instead of '=' in advanced filters",
                "Accept '=' and coerce into single-value array on the server",
              ],
            },
            {
              id: "row-2",
              cells: [
                "queryMetrics",
                "4.5% (98)",
                "High-cardinality dimensions need an explicit row limit and sort order",
                "Auto-fill default row limits and add concrete examples to tool schema",
              ],
            },
            {
              id: "row-3",
              cells: [
                "createScoreConfig",
                "78% (81/104)",
                "Wrong categories format passed when creating categorical score configs",
                "Accept a plain list of labels and assign sequential numeric values",
              ],
            },
            {
              id: "row-4",
              cells: [
                "patchReportDraft",
                "21%",
                "Wrong block format when upserting nested row@1 children",
                "Return the exact accepted block schema in validation error messages",
              ],
            },
          ],
        },
      },
    ] satisfies ReportBlock[];

    return (
      <ReportReader
        reportPath="/project/project-1/reports/tool-reliability"
        share={null}
        cta={defaultStoryCta}
        state={{
          type: "ready",
          history: [
            {
              number: 1,
              editedAt: new Date("2026-12-18T16:47:00Z"),
              documentIds: ["tool-reliability"],
            },
          ],
          report: {
            title: "Tool call reliability",
            visibility: "PRIVATE",
            number: 1,
            layout: {
              kind: "inbox",
              documents: ["tool-reliability"],
              propertyDisplay: [
                { key: "area", label: "Area" },
                {
                  key: "impact",
                  label: "Impact",
                  options: [{ value: "High", tone: "danger" }],
                },
              ],
            },
            documents: [
              {
                documentId: "tool-reliability",
                title: "Tool call reliability",
                properties: { area: "Tools", impact: "High" },
              },
            ],
          },
          document: {
            id: "tool-reliability",
            title: "Tool call reliability",
            jsonl: blocks.map((block) => JSON.stringify(block)).join("\n"),
          },
        }}
        deleteAction={{ onDelete: () => {} }}
        renderBlock={(block) =>
          block.schema === "table@1" && !("source" in block.props) ? (
            <ReportBlockView
              kind="table"
              state={{ ...block.props, type: "ready" }}
            />
          ) : null
        }
      />
    );
  },
});

export const SortReplayPrivacy = meta.story({
  name: "(Test) Replay excludes open report sort menu",
  render: () => (
    <>
      <span>Public report navigation sentinel</span>
      <ReportReader
        reportPath="/report"
        share={null}
        cta={defaultStoryCta}
        state={{
          type: "ready",
          history: [],
          report: {
            title: "Private report title sentinel",
            visibility: "PRIVATE",
            number: 1,
            layout: {
              kind: "inbox",
              documents: ["issue"],
              propertyDisplay: [
                { key: "secret", label: "Private sort label sentinel" },
              ],
            },
            documents: [
              {
                documentId: "issue",
                title: "Private document title sentinel",
                properties: { secret: "Private property value sentinel" },
              },
            ],
          },
          document: {
            id: "issue",
            title: "Private document title sentinel",
            jsonl: "",
          },
        }}
        deleteAction={{ onDelete: () => {} }}
        renderBlock={() => null}
      />
    </>
  ),
  play: async ({ canvas }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Sort documents" }),
    );
    await waitFor(() =>
      expect(
        within(document.body).getByText(
          "Private sort label sentinel ascending",
        ),
      ).toBeVisible(),
    );

    const { record, EventType } = await import("posthog-js/dist/rrweb");
    const snapshots: unknown[] = [];
    const stop = record({
      blockClass: "ph-no-capture",
      maskAllInputs: true,
      inlineStylesheet: false,
      emit: (event) => {
        if (event.type === EventType.FullSnapshot)
          snapshots.push(event.data.node);
      },
    });
    try {
      await waitFor(() => expect(snapshots.length).toBeGreaterThan(0));
      const serialized = JSON.stringify(snapshots);
      await expect(
        serialized.includes("Public report navigation sentinel"),
      ).toBe(true);
      await expect(
        [
          "Private report title sentinel",
          "Private document title sentinel",
          "Private sort label sentinel",
          "Private property value sentinel",
        ].filter((value) => serialized.includes(value)),
      ).toEqual([]);
    } finally {
      stop?.();
    }
  },
});

export const RevisionDocumentLinks = meta.story({
  name: "(Test) Revision links retain only visible documents",
  render: () => (
    <ReportReader
      reportPath="/report"
      share={null}
      cta={defaultStoryCta}
      state={{
        type: "ready",
        history: [
          {
            number: 3,
            editedAt: null,
            documentIds: ["issue"],
          },
          {
            number: 2,
            editedAt: null,
            documentIds: ["issue"],
          },
          {
            number: 1,
            editedAt: null,
            documentIds: [],
          },
        ],
        report: {
          title: "Report",
          visibility: "PRIVATE",
          number: 3,
          layout: { kind: "inbox", documents: ["issue"] },
          documents: [{ documentId: "issue", title: "Issue", properties: {} }],
        },
        document: { id: "issue", title: "Issue", jsonl: "" },
      }}
      deleteAction={{ onDelete: () => {} }}
      renderBlock={() => null}
    />
  ),
  play: async ({ canvas }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Revision history" }),
    );
    const body = within(document.body);
    await expect(
      body.getByRole("link", { name: /Revision 3/ }),
    ).toHaveAttribute("href", "/report/issue?revision=3");
    await expect(
      body.getByRole("link", { name: /Revision 2/ }),
    ).toHaveAttribute("href", "/report/issue?revision=2");
    await expect(
      body.getByRole("link", { name: /Revision 1/ }),
    ).toHaveAttribute("href", "/report?revision=1");
  },
});

export const ShareConfirmation = meta.story({
  name: "(Test) Share dialog shows warning before sharing with project",
  render: () => {
    const [visibility, setVisibility] = useState<"PRIVATE" | "PROJECT">(
      "PRIVATE",
    );
    return (
      <ReportReader
        reportPath="/report"
        cta={defaultStoryCta}
        state={{
          type: "ready",
          history: [],
          report: {
            title: "Incident review",
            visibility,
            number: 1,
            layout: { kind: "default" },
            documents: [],
          },
          document: { id: "main", title: "Incident review", jsonl: "" },
        }}
        share={{
          mode: "owner",
          visibility,
          canShare: true,
          isPending: false,
          onShare: async () => {
            setVisibility("PROJECT");
          },
          onUnshare: async () => {
            setVisibility("PRIVATE");
          },
        }}
        deleteAction={{ onDelete: () => {} }}
        renderBlock={() => null}
      />
    );
  },
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Share" }));
    const body = within(document.body);
    await expect(body.getByRole("button", { name: "Save" })).toBeDisabled();
    await userEvent.click(body.getByRole("radio", { name: /Project/ }));
    await waitFor(() =>
      expect(
        body.getByText(/visible to project members with report access/i),
      ).toBeVisible(),
    );
    await userEvent.click(
      body.getByRole("button", { name: "Share with project" }),
    );
    await waitFor(() => expect(canvas.getByText("Project")).toBeVisible());
  },
});

const onTestPeekEntity = fn();

export const EntityPillsAndSidebarOverflow = meta.story({
  name: "(Test) Entity pills trigger peek and sidebar overflows to +N",
  render: () => {
    const blocks = [
      {
        id: "links",
        schema: "text@1",
        props: {},
        content: [
          {
            type: "paragraph" as const,
            content: [
              { type: "text" as const, text: "See " },
              {
                type: "text" as const,
                text: "trace",
                marks: [
                  {
                    type: "link" as const,
                    attrs: { href: "/project/proj-1/traces/trace-1" },
                  },
                ],
              },
              { type: "text" as const, text: " and " },
              {
                type: "text" as const,
                text: "follow-up",
                marks: [
                  { type: "link" as const, attrs: { href: "doc:doc-2" } },
                ],
              },
              { type: "text" as const, text: "." },
            ],
          },
        ],
      },
    ] satisfies ReportBlock[];
    return (
      <ReportReader
        reportPath="/project/proj-1/reports/rep-1"
        share={null}
        cta={defaultStoryCta}
        linkContext={{ projectId: "proj-1", reportId: "rep-1" }}
        resolvedEntities={{
          traces: { "trace-1": "checkout-workflow" },
          observations: {},
          skills: {},
        }}
        onPeekEntity={onTestPeekEntity}
        state={{
          type: "ready",
          history: [],
          report: {
            title: "Incident summary",
            visibility: "PRIVATE",
            number: 1,
            layout: {
              kind: "inbox",
              documents: ["main", "doc-2"],
              propertyDisplay: [
                {
                  key: "Status",
                  label: "Status",
                  options: [{ value: "Mitigated", tone: "success" }],
                },
                {
                  key: "Priority",
                  label: "Priority",
                  options: [{ value: "P1", tone: "danger" }],
                },
                { key: "Area", label: "Area" },
                { key: "Traces", label: "Traces" },
              ],
            },
            documents: [
              {
                documentId: "main",
                title: "Checkout latency spike",
                properties: {
                  Status: "Mitigated",
                  Priority: "P1",
                  Area: "Answer quality",
                  Traces: "32",
                },
              },
              {
                documentId: "doc-2",
                title: "Duplicate refund confirmations",
                properties: {
                  Status: "Mitigated",
                  Priority: "P1",
                  Area: "Refunds",
                  Traces: "14",
                },
              },
            ],
          },
          document: {
            id: "main",
            title: "Checkout latency spike",
            jsonl: blocks.map((block) => JSON.stringify(block)).join("\n"),
          },
        }}
        deleteAction={{ onDelete: () => {} }}
        renderBlock={() => null}
      />
    );
  },
  play: async ({ canvas }) => {
    const tracePill = canvas.getByRole("link", { name: "checkout-workflow" });
    await expect(tracePill).toHaveAttribute(
      "href",
      "/project/proj-1/traces/trace-1",
    );
    await userEvent.click(tracePill);
    await expect(onTestPeekEntity).toHaveBeenCalledWith({
      kind: "trace",
      traceId: "trace-1",
      href: "/project/proj-1/traces/trace-1",
    });

    const docPill = canvas.getByRole("link", {
      name: "Duplicate refund confirmations",
    });
    await expect(docPill).toHaveAttribute(
      "href",
      "/project/proj-1/reports/rep-1/doc-2",
    );

    await waitFor(() => {
      expect(canvas.getAllByText(/^\+\d+$/).length).toBeGreaterThan(0);
    });
  },
});

const longHeadingReport = [
  {
    id: "section-overview",
    schema: "text@1",
    props: {},
    content: [
      {
        type: "heading",
        attrs: { level: 2 },
        content: [{ type: "text", text: "Overview" }],
      },
      {
        type: "paragraph",
        content: [
          {
            type: "text",
            text: "Summary of production latency and error-rate changes across the checkout assistant after the tool-calling rollout. ".repeat(
              16,
            ),
          },
        ],
      },
      {
        type: "heading",
        attrs: { level: 3 },
        content: [{ type: "text", text: "Latency regression" }],
      },
      {
        type: "paragraph",
        content: [
          {
            type: "text",
            text: "Hourly p95 latency rose from 1.2s to 4.8s during peak traffic because lookup retries waited synchronously. ".repeat(
              16,
            ),
          },
        ],
      },
      {
        type: "heading",
        attrs: { level: 2 },
        content: [{ type: "text", text: "Root cause" }],
      },
      {
        type: "paragraph",
        content: [
          {
            type: "text",
            text: "Terminal not_found responses from the order service were classified as transient timeouts and retried up to eight times. ".repeat(
              16,
            ),
          },
        ],
      },
      {
        type: "heading",
        attrs: { level: 2 },
        content: [{ type: "text", text: "Mitigation plan" }],
      },
      {
        type: "paragraph",
        content: [
          {
            type: "text",
            text: "Treat not_found as terminal in the adapter and cap retry budgets per tool call to 850ms. ".repeat(
              16,
            ),
          },
        ],
      },
      {
        type: "heading",
        attrs: { level: 3 },
        content: [{ type: "text", text: "Rollout checklist" }],
      },
      {
        type: "paragraph",
        content: [
          {
            type: "text",
            text: "Run a 30-minute canary with synthetic slow backends and confirm zero retry bursts before full rollout. ".repeat(
              16,
            ),
          },
        ],
      },
      {
        type: "heading",
        attrs: { level: 4 },
        content: [{ type: "text", text: "Canary metrics" }],
      },
      {
        type: "paragraph",
        content: [
          {
            type: "text",
            text: "Track p95 latency, timeout count, and retry rate across checkout traces during the 30-minute canary window. ".repeat(
              16,
            ),
          },
        ],
      },
    ],
  },
  {
    id: "cta-edit-prompt",
    schema: "cta@1",
    props: {
      title: "Update the checkout prompt to confirm missing order IDs",
      description:
        "Draft support/checkout-v2 and add a regression evaluator for retry loops.",
      action: {
        kind: "halo",
        label: "Edit prompt with Halo",
        prompt:
          "Update support/checkout-v2 so the assistant asks customers to confirm their order ID when lookup_order returns not_found.",
      },
    },
  },
  {
    id: "cta-fix-adapter",
    schema: "cta@1",
    props: {
      title: "Treat not_found as terminal in the lookup_order adapter",
      description:
        "Update the retry classifier and add a replay test for missing orders.",
      action: {
        kind: "coding_agent",
        prompt:
          "In the lookup_order adapter, return not_found as a terminal result instead of a retryable error.",
      },
    },
  },
] satisfies ReportBlock[];

export const TableOfContentsNavigation = meta.story({
  name: "(Test) Table of contents shows floating preview on bar hover and scrolls to headings and CTAs",
  render: () => {
    const jsonl = longHeadingReport
      .map((block) => JSON.stringify(block))
      .join("\n");
    return (
      <ReportReader
        reportPath="/project/proj-1/reports/rep-toc"
        share={null}
        cta={defaultStoryCta}
        state={{
          type: "ready",
          history: [],
          report: {
            title: "Checkout latency postmortem",
            visibility: "PRIVATE",
            number: 1,
            layout: { kind: "default" },
            documents: [],
          },
          document: {
            id: "main",
            title: "Checkout latency postmortem",
            jsonl,
          },
        }}
        deleteAction={{ onDelete: () => {} }}
        renderBlock={() => null}
      />
    );
  },
  play: async ({ canvas }) => {
    const article = canvas.getByRole("article");
    const tocNav = canvas.getByRole("navigation", {
      name: "Table of contents",
    });
    const overviewLink = within(tocNav).getByRole("link", {
      name: "Overview",
    });
    const latencyLink = within(tocNav).getByRole("link", {
      name: "Latency regression",
    });
    const canaryLink = within(tocNav).getByRole("link", {
      name: "Canary metrics",
    });
    const ctaLink = within(tocNav).getByRole("link", {
      name: "Update the checkout prompt to confirm missing order IDs",
    });

    const getBarWidth = (link: HTMLElement) =>
      link
        .querySelector<HTMLElement>("[aria-hidden='true']")!
        .getBoundingClientRect().width;

    await expect(getBarWidth(overviewLink)).toBeGreaterThan(
      getBarWidth(latencyLink),
    );
    await expect(getBarWidth(latencyLink)).toBeGreaterThan(
      getBarWidth(canaryLink),
    );

    const idleCtaWidth = getBarWidth(ctaLink);
    await userEvent.hover(canaryLink);
    await waitFor(() => {
      expect(canvas.getByRole("tooltip")).toBeVisible();
    });
    const canaryTooltipLeft = canvas
      .getByRole("tooltip")
      .getBoundingClientRect().left;

    await userEvent.hover(ctaLink);
    await waitFor(() => {
      expect(canvas.getByRole("tooltip")).toBeVisible();
      expect(getBarWidth(ctaLink)).toBeGreaterThan(idleCtaWidth);
    });
    await expect(
      canvas.getByRole("tooltip").getBoundingClientRect().left,
    ).toBeCloseTo(canaryTooltipLeft, 1);
    await expect(canvas.getByRole("tooltip")).toHaveTextContent(
      "Update the checkout prompt to confirm missing order IDs",
    );

    await userEvent.click(ctaLink);
    await expect(ctaLink).toHaveAttribute("aria-current", "location");
    await waitFor(() => {
      expect(article.scrollTop).toBeGreaterThan(0);
    });
  },
});

const onPrefillHalo = fn();
const onOpenInAgent = fn();

export const CtaBanners = meta.story({
  name: "(Test) CTA banners prefill Halo and preview coding-agent prompts",
  render: () => {
    const blocks = [
      {
        id: "summary",
        schema: "text@1",
        props: {},
        content: [
          {
            type: "paragraph" as const,
            content: [
              {
                type: "text" as const,
                text: "During the 18 Nov rollout, refund chats retried missing order IDs eight times before timing out. Update the prompt instructions in Langfuse and fix the retry mapping in the tool adapter.",
              },
            ],
          },
        ],
      },
      {
        id: "cta-edit-prompt",
        schema: "cta@1",
        props: {
          title: "Update the refund prompt to confirm missing order IDs",
          description:
            "Draft support/refund-v2 and add a regression evaluator.",
          action: {
            kind: "halo",
            label: "Edit prompt with Halo",
            prompt:
              "Update prompt support/refund-v2 so the assistant asks customers to confirm their order ID when lookup_order returns not_found, then suggest an evaluator to catch retry loops.",
          },
        },
      },
      {
        id: "cta-fix-adapter",
        schema: "cta@1",
        props: {
          title: "Treat not_found as terminal in the lookup_order tool adapter",
          description: "Update the retry classifier and add a replay test.",
          action: {
            kind: "coding_agent",
            prompt:
              "In the lookup_order tool adapter, return not_found as a terminal result instead of a retryable error so the order assistant stops looping on missing order IDs. Add a regression test covering missing order, valid order, and timeout cases.",
          },
        },
      },
    ] satisfies ReportBlock[];

    return (
      <ReportReader
        reportPath="/project/proj-1/reports/rep-cta"
        share={null}
        linkContext={{
          projectId: "proj-1",
          reportId: "rep-cta",
          origin: "https://cloud.langfuse.com",
        }}
        cta={{
          halo: { status: "ready", onPrefill: onPrefillHalo },
          codingAgent: {
            rememberedTool: "cursor",
            onOpenIn: onOpenInAgent,
          },
        }}
        state={{
          type: "ready",
          history: [
            {
              number: 3,
              editedAt: new Date("2026-12-17T10:00:00Z"),
              documentIds: ["main"],
            },
          ],
          report: {
            title: "Order assistant retry investigation",
            visibility: "PRIVATE",
            number: 3,
            layout: { kind: "default" },
            documents: [{ documentId: "main", title: "Main", properties: {} }],
          },
          document: {
            id: "main",
            title: "Order assistant retry investigation",
            jsonl: blocks.map((block) => JSON.stringify(block)).join("\n"),
          },
        }}
        deleteAction={{ onDelete: () => {} }}
        renderBlock={() => null}
      />
    );
  },
  play: async ({ canvas }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Edit prompt with Halo" }),
    );
    await expect(onPrefillHalo).toHaveBeenCalledWith(
      expect.stringContaining(
        'Source report: "Order assistant retry investigation" (reportId: rep-cta, documentId: main, revision: 3, https://cloud.langfuse.com/project/proj-1/reports/rep-cta/main)',
      ),
    );

    const previewButton = canvas.getByRole("button", {
      name: "Preview prompt",
    });
    await userEvent.click(previewButton);
    await expect(
      canvas.getByText(
        /Reference: Langfuse report "Order assistant retry investigation"/,
      ),
    ).toBeVisible();

    await userEvent.click(
      canvas.getByRole("button", { name: /Open in Cursor/i }),
    );
    await expect(onOpenInAgent).toHaveBeenCalledWith(
      "cursor",
      expect.stringContaining(
        "cursor://anysphere.cursor-deeplink/prompt?text=",
      ),
    );
  },
});

import { useState } from "react";
import { ReportBlock as ReportBlockView } from "./components/ReportBlock/ReportBlock";
import { expect, userEvent, waitFor, within } from "storybook/test";
import preview from "../../../../../../../.storybook/preview";
import { type ReportBlock } from "@/src/features/reports/schema";
import { ReportReader } from "./ReportReader";

const meta = preview.meta({
  component: ReportReader,
  parameters: { layout: "fullscreen" },
});

const issueRows = [
  ["SUP-184 · Slow answers after policy lookup rollout", "Mitigated", "P1"],
  ["SUP-191 · Duplicate refund confirmations", "In progress", "P2"],
  ["SUP-197 · Outdated EEA returns window", "In review", "P2"],
  ["SUP-203 · Escalation loses the previous order", "Open", "P3"],
] as const;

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
    const issueBlocks = [
      {
        id: "slow-answer-report",
        schema: "text@1",
        props: {},
        content: [
          paragraph(
            "Customers waited several seconds for their first answer or saw the chat time out. During the 18 Nov rollout, 118 of 326 production requests exceeded 2.5 s, including 19 timeouts. The impact was concentrated in refund and returns questions that call the policy service.",
          ),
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
    const documents = issueRows.map(([title, Status, Priority], index) => ({
      documentId: index === 0 ? "main" : `issue-${index}`,
      title,
      properties: { Status, Priority },
    }));
    return (
      <ReportReader
        reportPath="/project/project-1/reports/support-issues"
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

export const SortReplayPrivacy = meta.story({
  name: "(Test) Replay excludes open report sort menu",
  render: () => (
    <>
      <span>Public report navigation sentinel</span>
      <ReportReader
        reportPath="/report"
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
        renderBlock={() => null}
      />
    );
  },
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Share" }));
    const body = within(document.body);
    await expect(body.getByRole("button", { name: "Save" })).toBeDisabled();
    await userEvent.click(body.getByRole("radio", { name: /Project/ }));
    await expect(
      body.getByText(/visible to project members with report access/i),
    ).toBeVisible();
    await userEvent.click(
      body.getByRole("button", { name: "Share with project" }),
    );
    await waitFor(() => expect(canvas.getByText("Project")).toBeVisible());
  },
});

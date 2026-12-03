import { useState, type ComponentProps } from "react";
import { expect, fn } from "storybook/test";
import preview from "../../../../.storybook/preview";
import { NotebookBlocks } from "../NotebookBlocks/NotebookBlocks";
import { EvidenceEmbed } from "../NotebookBlocks/components/EvidenceEmbed/EvidenceEmbed";
import { EvidenceTable } from "../NotebookBlocks/components/EvidenceTable/EvidenceTable";
import { NotebookChart } from "../NotebookChart";
import { type NotebookBlock } from "../schema";
import { NotebookReader } from "./NotebookReader";
import { NotebookPublishControls } from "./components/NotebookPublishControls/NotebookPublishControls";

const projectId = "project-1";
const notebooksPath = `/project/${projectId}/notebooks`;
const notebookPath = `${notebooksPath}/weekly-review`;
const baseArgs = { notebooksPath, notebookPath };
const publishedAt = new Date("2026-12-01T12:00:00Z");
const publication = { revision: 2, url: `${notebookPath}?revision=2` };

const blocks = [
  {
    id: "summary",
    schema: "text@1",
    props: {},
    content: [
      {
        type: "paragraph",
        content: [
          { type: "text", text: "Support requests from the past week." },
        ],
      },
    ],
  },
  {
    id: "requests",
    schema: "chart@1",
    props: {
      title: "Total observations",
      query: {
        schema: "metrics@2",
        view: "observations",
        metrics: [{ measure: "count", aggregation: "count" }],
        dimensions: [],
        filters: [],
        timeDimension: null,
        fromTimestamp: "2026-11-24T00:00:00Z",
        toTimestamp: "2026-12-01T00:00:00Z",
        orderBy: null,
      },
      display: { kind: "big-number", format: { style: "decimal" } },
    },
  },
  {
    id: "observations",
    schema: "table@1",
    props: {
      columns: [{ field: "name", label: "Observation" }],
      source: {
        kind: "query",
        query: {
          schema: "observations@1",
          select: ["name"],
          lookbackHours: 168,
          limit: 10,
        },
      },
    },
  },
  {
    id: "evidence",
    schema: "embed@1",
    props: { target: { kind: "trace", id: "trace-1" } },
  },
] satisfies NotebookBlock[];

const document = {
  id: "main",
  title: "Support overview",
  content: (
    <NotebookBlocks
      jsonl={blocks.map((block) => JSON.stringify(block)).join("\n")}
      renderLiveBlock={(block) => {
        if (block.schema === "chart@1") {
          return (
            <NotebookChart
              block={block}
              state={{ type: "ready", rows: [{ count_count: 426 }] }}
            />
          );
        }
        if (block.schema === "table@1") {
          return (
            <EvidenceTable
              columns={["Observation"]}
              rows={[{ id: "observation-1", cells: ["Classify request"] }]}
            />
          );
        }
        return (
          <EvidenceEmbed
            projectId={projectId}
            target={block.props.target}
            entries={[
              {
                id: "trace-1",
                traceId: "trace-1",
                name: "Support request",
                timestamp: publishedAt,
                input: "Where can I find my invoice?",
                output: "Open Settings → Billing.",
              },
            ]}
          />
        );
      }}
    />
  ),
};

const draft = {
  type: "ready",
  notebook: {
    title: "Weekly review",
    number: 2,
    publishedAt: null,
    layout: { kind: "default" },
    documents: [],
  },
  history: [
    { number: 2, publishedAt: null },
    { number: 1, publishedAt },
  ],
  document,
} satisfies ComponentProps<typeof NotebookReader>["state"];

const onValidate = fn();
const onPublish = fn();

function PublishDemo() {
  const [stage, setStage] = useState<"draft" | "validated" | "published">(
    "draft",
  );
  return (
    <NotebookPublishControls
      notebookPath={notebookPath}
      revision={draft.notebook.number}
      approval={stage === "validated" ? "ready" : "required"}
      publication={stage === "published" ? publication : undefined}
      isPending={false}
      onValidate={() => {
        onValidate();
        setStage("validated");
      }}
      onPublish={() => {
        onPublish();
        setStage("published");
      }}
    />
  );
}

const meta = preview.meta({ component: NotebookReader, args: baseArgs });

export const Draft = meta.story({
  name: "(Test) Draft",
  args: { state: { ...draft, publishControls: <PublishDemo /> } },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Total observations")).toBeVisible();
    await expect(canvas.getByText("426")).toBeVisible();
    await expect(canvas.getByText("Classify request")).toBeVisible();
    await expect(
      canvas.getByRole("link", { name: "Open trace" }),
    ).toBeVisible();
  },
});

export const PinnedPublication = meta.story({
  name: "(Test) Pinned publication",
  args: {
    revision: 2,
    state: {
      ...draft,
      notebook: {
        ...draft.notebook,
        publishedAt,
        layout: { kind: "inbox", documents: ["main", "follow-up"] },
        documents: [
          {
            documentId: "main",
            title: document.title,
            properties: { Status: "Reviewed" },
          },
          { documentId: "follow-up", title: "Follow-up", properties: {} },
        ],
      },
      history: [{ number: 2, publishedAt }],
    },
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByText("Revision history"));
    await expect(
      canvas.getByRole("link", { name: "Publication 2" }),
    ).toHaveAttribute("href", publication.url);
    await expect(
      canvas.getByRole("link", { name: "Follow-up" }),
    ).toHaveAttribute("href", `${notebookPath}/follow-up?revision=2`);
    await expect(
      canvas.queryByRole("button", { name: "Validate draft" }),
    ).not.toBeInTheDocument();
  },
});

export const EmptyInbox = meta.story({
  name: "(Test) Empty Inbox",
  args: {
    state: {
      type: "ready",
      notebook: {
        title: "Review inbox",
        number: 1,
        publishedAt: null,
        layout: { kind: "inbox", documents: [] },
        documents: [],
      },
    },
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText("This Inbox has no visible documents."),
    ).toBeVisible();
  },
});

export const PublishApproval = meta.story({
  name: "(Test) Publish approval",
  args: { state: { ...draft, publishControls: <PublishDemo /> } },
  play: async ({ canvas, userEvent }) => {
    const approve = { name: "Approve and publish revision 2" };
    await expect(canvas.queryByRole("button", approve)).not.toBeInTheDocument();
    await userEvent.click(
      canvas.getByRole("button", { name: "Validate draft" }),
    );
    await expect(onValidate).toHaveBeenCalledOnce();
    await userEvent.click(canvas.getByRole("button", approve));
    await expect(onPublish).toHaveBeenCalledOnce();
    await expect(
      canvas.getByRole("link", { name: "Open publication 2" }),
    ).toHaveAttribute("href", publication.url);
  },
});

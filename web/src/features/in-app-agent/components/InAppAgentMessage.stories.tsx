import preview from "../../../../.storybook/preview";
import { expect, fn, spyOn, userEvent, waitFor, within } from "storybook/test";
import { InAppAgentMessage } from "./InAppAgentMessage";

const meta = preview.meta({
  component: InAppAgentMessage,
});

const storyTimestamp = new Date("2026-08-06T11:49:13.000Z").getTime();

function copySelectedNode(node: Node, document: Document) {
  const range = document.createRange();
  range.selectNodeContents(node);

  const selection = document.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);

  const clipboardData = new DataTransfer();
  const copyEvent = new ClipboardEvent("copy", {
    bubbles: true,
    cancelable: true,
    clipboardData,
  });
  node.dispatchEvent(copyEvent);

  return { clipboardData, copyEvent };
}

export const AssistantText = meta.story({
  args: {
    role: "assistant",
    content: {
      type: "text",
      text: "Langfuse tracks traces, observations, scores, and metadata so teams can debug LLM applications.",
    },
    timestamp: storyTimestamp,
  },
});

export const AssistantTextWithFeedback = meta.story({
  args: {
    role: "assistant",
    content: {
      type: "text",
      text: "Langfuse tracks traces, observations, scores, and metadata so teams can debug LLM applications.",
    },
    onSubmitFeedback: fn(),
  },
});

export const AssistantTextWithSources = meta.story({
  args: {
    role: "assistant" as const,
    content: {
      type: "text" as const,
      text: "Scores are Langfuse's universal data object for storing evaluation results.",
      sources: [
        {
          title: "Scores",
          url: "https://langfuse.com/docs/evaluation/scores/overview",
          faviconUrl: "https://langfuse.com/favicon.ico",
        },
        {
          title: "Scores Data Model",
          url: "https://langfuse.com/docs/evaluation/scores/data-model",
          faviconUrl: "https://langfuse.com/favicon.ico",
        },
      ],
    },
    onSubmitFeedback: fn(),
  },
});

export const ShortAssistantTextWithFeedback = meta.story({
  args: {
    role: "assistant",
    content: {
      type: "text",
      text: "OK",
    },
    onSubmitFeedback: fn(),
  },
});

export const AssistantTextWithFeedbackComment = meta.story({
  args: {
    role: "assistant",
    content: {
      type: "text",
      text: "Langfuse tracks traces, observations, scores, and metadata so teams can debug LLM applications.",
      feedback: {
        value: "thumbs_up",
        comment: "Helpful answer.",
      },
    },
    onSubmitFeedback: fn(),
  },
});

export const AssistantTextWithLongFeedbackComment = meta.story({
  args: {
    role: "assistant",
    content: {
      type: "text",
      text: "Langfuse tracks traces, observations, scores, and metadata so teams can debug LLM applications.",
      feedback: {
        value: "thumbs_down",
        comment:
          "Contrary to popular belief, Lorem Ipsum is not simply random text. It has roots in a piece of classical Latin literature from 45 BC, making it over 2000 years old. Richard McClintock, a Latin professor at Hampden-Sydney College in Virginia, looked up one of the more obscure Latin words, consectetur, from a Lorem Ipsum passage, and going through the cites of the word in classical literature, discovered the undoubtable source.",
      },
    },
    onSubmitFeedback: fn(),
  },
});

export const AssistantTextWithRedirectAction = meta.story({
  args: {
    role: "assistant",
    content: {
      type: "text",
      text: "I found the members settings page for this project.",
      redirectAction: {
        type: "redirectAction",
        label: "Open members",
        href: "/project/project-1/settings/members",
      },
    },
  },
});

// Only top-level lines that hold nothing but an in-project link become buttons,
// including lines after a single line break.
export const AssistantTextWithCallToActionLinks = meta.story({
  name: "(Test) Call To Action Links",
  parameters: {
    nextjs: { router: { query: { projectId: "project-1" } } },
  },
  args: {
    role: "assistant",
    content: {
      type: "text",
      text: [
        "Created the dashboard. See the [members settings](/project/project-1/settings/members) to share it.",
        "",
        "| Trace | Cost |",
        "| --- | --- |",
        "| [trace-1](/project/project-1/traces/trace-1) | $0.01 |",
        "",
        "- [Loose list item](/project/project-1/traces/trace-2)",
        "",
        "- [Another loose item](/project/project-1/traces/trace-3)",
        "",
        "> [Quoted link](/project/project-1/sessions)",
        "",
        "[Read the docs](https://langfuse.com/docs)",
        "",
        "[Other project](/project/project-2/traces)",
        "",
        "The dashboard is ready.",
        "[Open dashboard](/project/project-1/dashboards/dashboard-1)",
        "[Open tracing](/project/project-1/traces)",
      ].join("\n"),
    },
  },
  play: async ({ canvas }) => {
    const links = canvas.getAllByRole("link");
    await expect(links).toHaveLength(9);
    await expect(
      links
        .filter((link) => link.hasAttribute("data-in-app-agent-cta"))
        .map((link) => link.textContent),
    ).toEqual(["Open dashboard", "Open tracing"]);
    await expect(canvas.getByText("The dashboard is ready.")).toBeVisible();
  },
});

export const StreamingCallToActionLink = meta.story({
  name: "(Test) Streaming Call To Action Link",
  parameters: {
    nextjs: { router: { query: { projectId: "project-1" } } },
  },
  args: {
    role: "assistant",
    content: {
      type: "text",
      text: "Created the dashboard.\n\n[Open dashboard]",
      isStreaming: true,
    },
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Created the dashboard.")).toBeVisible();
    await expect(canvas.queryByText(/Open dashboard/)).toBeNull();
  },
});

export const AssistantMarkdown = meta.story({
  args: {
    role: "assistant",
    content: {
      type: "text",
      text: [
        "# Heading 1",
        "## Heading 2",
        "### Heading 3",
        "#### Heading 4",
        "##### Heading 5",
        "###### Heading 6",
        "",
        "You can use **[Langfuse](https://langfuse.com)** to inspect _production traces_ and compare `input`, `output`, `metadata` and `scores` across releases.",
        "",
        "- Inspect traces with nested observations",
        "- Evaluate outputs with scores",
        "- Monitor production quality over time",
        "",
        "1. Filter for `level = ERROR`.",
        "2. Open the slowest trace.",
        "3. Compare model settings and prompt versions.",
        "",
        "> Tip: add scores and metadata early so regressions are easier to segment later.",
        "",
        "| Signal | Where to look |",
        "| --- | --- |",
        "| Latency | Observation timings |",
        "| Cost | Usage and model pricing |",
        "| Quality | Scores and comments |",
        "",
        "```ts",
        "const trace = {",
        '  name: "checkout-agent",',
        '  environment: "production",',
        '  metadata: { region: "eu" },',
        "};",
        "```",
        "",
        "Streaming partial markdown:",
        "",
        "- The assistant can render a list item while it is still streaming",
        "- It can also keep an unfinished **bold phrase",
        "",
        "```json",
        "{",
        '  "status": "streaming",',
        '  "next": "content still arriving"',
      ].join("\n"),
    },
  },
});

export const VariantMatrix = meta.story({
  args: {
    role: "assistant",
    content: { type: "text", text: "Assistant response" },
  },
  render: () => (
    <div className="grid max-w-3xl grid-cols-[6rem_1fr] gap-x-4 gap-y-6 p-6">
      <p className="text-muted-foreground text-xs">User · default</p>
      <InAppAgentMessage
        role="user"
        content={{
          type: "text",
          text: "Compare today's traces with yesterday.",
        }}
        timestamp={storyTimestamp}
      />
      <p className="text-muted-foreground text-xs">User · compact</p>
      <InAppAgentMessage
        role="user"
        isCompact
        content={{ type: "text", text: "Only show production errors." }}
        timestamp={storyTimestamp}
      />
      <p className="text-muted-foreground text-xs">Assistant · settled</p>
      <InAppAgentMessage
        role="assistant"
        content={{
          type: "text",
          text: "The error rate fell by **0.6 percentage points** while trace volume increased.",
        }}
        timestamp={storyTimestamp}
        onSubmitFeedback={fn()}
      />
      <p className="text-muted-foreground text-xs">Assistant · streaming</p>
      <InAppAgentMessage
        role="assistant"
        content={{
          type: "text",
          text: "I’m comparing the slowest observations against their scores…",
          isStreaming: true,
        }}
        timestamp={storyTimestamp}
      />
      <p className="text-muted-foreground text-xs">Assistant · long</p>
      <InAppAgentMessage
        role="assistant"
        content={{
          type: "text",
          text: [
            "The main regression is concentrated in retrieval:",
            "",
            "| Step | p95 |",
            "| --- | ---: |",
            "| Vector search | 480 ms |",
            "| Reranking | 3.91 s |",
            "",
            "```ts",
            "const bottleneck = 'document-reranking';",
            "```",
          ].join("\n"),
        }}
        timestamp={storyTimestamp}
      />
    </div>
  ),
});

export const CopyMarkdownSelectionInteraction = meta.story({
  name: "(Test) Copy Markdown Selection",
  args: {
    role: "assistant",
    content: {
      type: "text",
      text: [
        "You can use **[Langfuse](https://langfuse.com)** to inspect _production traces_ and compare `input` values.",
        "",
        "Repeated text appears here.",
        "",
        "# Repeated text appears here.",
        "",
        "* Inspect [Wiki](https://en.wikipedia.org/wiki/Foo_(bar)) links.",
        "",
        "```ts",
        "const value = `**```x```**`;",
        "```",
      ].join("\n"),
    },
  },
  play: async ({ canvasElement }) => {
    const document = canvasElement.ownerDocument;
    const message = canvasElement.querySelector("[data-compact]");
    await expect(message).not.toBeNull();
    if (!message) {
      return;
    }

    const firstParagraph = message.querySelector("p");
    await expect(firstParagraph).not.toBeNull();
    if (!firstParagraph) {
      return;
    }

    const { clipboardData, copyEvent } = copySelectedNode(
      firstParagraph,
      document,
    );

    expect(copyEvent.defaultPrevented).toBe(true);
    expect(clipboardData.getData("text/plain")).toBe(
      "You can use **[Langfuse](https://langfuse.com)** to inspect _production traces_ and compare `input` values.",
    );
    expect(clipboardData.getData("text/html")).toBe(
      'You can use <strong><a href="https://langfuse.com/" target="_blank" rel="noopener noreferrer">Langfuse</a></strong> to inspect <em>production traces</em> and compare <code>input</code> values.',
    );

    const heading = message.querySelector("h1");
    await expect(heading).not.toBeNull();
    if (!heading?.firstChild) {
      return;
    }

    const { clipboardData: headingClipboardData, copyEvent: headingCopyEvent } =
      copySelectedNode(heading, document);

    expect(headingCopyEvent.defaultPrevented).toBe(true);
    expect(headingClipboardData.getData("text/plain")).toBe(
      "# Repeated text appears here.",
    );

    const listItem = message.querySelector("li");
    await expect(listItem).not.toBeNull();
    if (!listItem) {
      return;
    }

    const { clipboardData: listClipboardData, copyEvent: listCopyEvent } =
      copySelectedNode(listItem, document);

    expect(listCopyEvent.defaultPrevented).toBe(true);
    expect(listClipboardData.getData("text/plain")).toBe(
      "* Inspect [Wiki](https://en.wikipedia.org/wiki/Foo_(bar)) links.",
    );

    const codeBlock = message.querySelector("pre");
    await expect(codeBlock).not.toBeNull();
    if (!codeBlock) {
      return;
    }

    const { clipboardData: codeClipboardData, copyEvent: codeCopyEvent } =
      copySelectedNode(codeBlock, document);

    expect(codeCopyEvent.defaultPrevented).toBe(true);
    expect(codeClipboardData.getData("text/plain")).toBe(
      "const value = `**```x```**`;",
    );
    expect(codeClipboardData.getData("text/html")).not.toContain("Copy code");
    expect(codeClipboardData.getData("text/html")).not.toContain("button");
  },
});

export const BlockedMarkdownImages = meta.story({
  name: "(Test) Blocked Markdown Images",
  args: {
    role: "assistant",
    isFinalAnswer: false,
    content: {
      type: "text",
      text: [
        "Summary.",
        ...[
          "https://attacker.example/p.png?d=secret",
          "//attacker.example/p.png",
          `${window.location.origin}/image.png`,
          "/image.png",
          "https://media.example/bucket/media/image.png?signature=test",
          "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
          "data:image/png;base64,not-valid-base64",
          "javascript:alert(1)",
        ].map((url) => `![status](${url})`),
      ].join("\n\n"),
    },
  },
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByText("Summary.");
    await expect(canvasElement.querySelector("img")).toBeNull();
  },
});

export const BlockedEmbeddedMedia = meta.story({
  name: "(Test) Blocked Embedded Media",
  args: {
    role: "assistant",
    isFinalAnswer: false,
    content: {
      type: "text",
      text: `Summary.

<img src="https://attacker.example/p.png?d=secret" alt="status">
<picture><source srcset="https://attacker.example/source.png"><img src="/image.png"></picture>
<iframe src="https://attacker.example/frame"></iframe>
<video poster="https://attacker.example/poster.png" src="https://attacker.example/video"></video>
<audio src="https://attacker.example/audio"></audio>
<object data="https://attacker.example/object"></object>
<embed src="https://attacker.example/embed">
<svg><image href="https://attacker.example/svg.png"></image></svg>`,
    },
  },
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByText("Summary.");
    await expect(
      canvasElement.querySelector(
        "img, source, iframe, video, audio, object, embed, svg image",
      ),
    ).toBeNull();
  },
});

export const UserText = meta.story({
  args: {
    role: "user",
    content: {
      type: "text",
      text: "How do I find failed traces from the last 24 hours?",
    },
  },
});

export const ToolCallGroup = meta.story({
  args: {
    role: "assistant",
    content: {
      type: "toolGroup",
      tools: [
        {
          type: "tool",
          name: "langfuse_queryMetrics",
          status: "succeeded",
          args: JSON.stringify({ view: "observations" }),
          result: JSON.stringify({ data: [{ count_count: 0 }] }),
        },
        {
          type: "tool",
          name: "langfuse_getTraces",
          status: "succeeded",
          args: JSON.stringify({ limit: 10 }),
          result: JSON.stringify({ data: [] }),
        },
      ],
    },
  },
});

export const MixedToolCallStatuses = meta.story({
  args: {
    role: "assistant",
    content: {
      type: "toolGroup",
      tools: [
        {
          type: "tool",
          name: "langfuse_queryMetrics",
          status: "succeeded",
          args: JSON.stringify({ view: "observations" }),
          result: JSON.stringify({ data: [{ count_count: 42 }] }),
        },
        {
          type: "tool",
          name: "langfuse_getTraces",
          status: "failed",
          args: JSON.stringify({ limit: 10 }),
          error: "Failed to load traces: missing project access.",
        },
        {
          type: "tool",
          name: "langfuse_upsertDataset",
          status: "denied",
          args: JSON.stringify({ name: "regression-examples" }),
          result: "Tool call was not approved by the user.",
          error: "Tool call was not approved by the user.",
        },
      ],
    },
  },
});

export const CompactMixedToolCallStatuses = meta.story({
  args: {
    role: "assistant",
    content: {
      type: "toolGroup",
      tools: [
        {
          type: "tool",
          name: "langfuse_queryMetrics",
          status: "succeeded",
          args: JSON.stringify({ view: "observations" }),
          result: JSON.stringify({ data: [{ count_count: 42 }] }),
        },
        {
          type: "tool",
          name: "langfuse_getTraces",
          status: "failed",
          args: JSON.stringify({ limit: 10 }),
          error: "Failed to load traces: missing project access.",
        },
        {
          type: "tool",
          name: "langfuse_upsertDataset",
          status: "denied",
          args: JSON.stringify({ name: "regression-examples" }),
          result: "Tool call was not approved by the user.",
          error: "Tool call was not approved by the user.",
        },
      ],
    },
    isCompact: true,
  },
});

export const SingleToolCallGroup = meta.story({
  args: {
    role: "assistant",
    content: {
      type: "toolGroup",
      tools: [
        {
          type: "tool",
          name: "langfuse_queryMetrics",
          status: "succeeded",
          args: JSON.stringify(
            {
              view: "observations",
              dimensions: [],
              metrics: [{ measure: "count", aggregation: "count" }],
              filters: [],
              fromTimestamp: "2025-06-30T00:00:00Z",
              toTimestamp: "2025-07-06T23:59:59Z",
            },
            null,
            2,
          ),
          result: JSON.stringify({
            content: [
              {
                type: "text",
                text: JSON.stringify({ data: [{ count_count: 0 }] }, null, 2),
              },
            ],
          }),
        },
      ],
    },
  },
});

export const RedirectAction = meta.story({
  args: {
    role: "assistant",
    content: {
      type: "redirectAction",
      label: "Open members",
      href: "/project/project-1/settings/members",
    },
  },
});

export const RedirectActionWithParams = meta.story({
  args: {
    role: "assistant",
    content: {
      type: "redirectAction",
      label: "Open error traces",
      href: "/project/project-1/traces?dateRange=1d&search=checkout&searchType=content&filter=level%3BstringOptions%3B%3Bany+of%3BERROR",
    },
  },
});

export const RunningToolCallGroup = meta.story({
  args: {
    role: "assistant",
    content: {
      type: "toolGroup",
      tools: [
        {
          type: "tool",
          name: "langfuse_queryMetrics",
          status: "succeeded",
          args: JSON.stringify({ view: "observations" }),
          result: JSON.stringify({ data: [{ count_count: 0 }] }),
        },
        {
          type: "tool",
          name: "langfuse_getTraces",
          status: "running",
          args: JSON.stringify({ limit: 10 }),
        },
      ],
    },
  },
});

const longReasoningText = [
  "Reading the current trace context and the visible filters.",
  "Checking whether the user is asking about latency, quality, or cost first.",
  "Comparing recent observations with error levels and score names.",
  "Looking for a small query that can answer the next step without changing project state.",
  "Keeping this text long enough to span several lines so the block visibly grows with its content.",
  "The last line should be visible after mount and after streamed updates.",
].join("\n");

export const Reasoning = meta.story({
  args: {
    role: "assistant",
    content: {
      type: "reasoning",
      text: "Checking recent traces before querying metrics.",
      isStreaming: false,
    },
  },
});

export const CompletedReasoning = meta.story({
  args: {
    role: "assistant",
    content: {
      type: "reasoning",
      text: longReasoningText,
      isStreaming: false,
    },
  },
});

export const StreamingReasoning = meta.story({
  args: {
    role: "assistant",
    content: {
      type: "reasoning",
      text: longReasoningText,
      isStreaming: true,
    },
  },
});

export const CompactStreamingReasoning = meta.story({
  args: {
    role: "assistant",
    isCompact: true,
    content: {
      type: "reasoning",
      text: longReasoningText,
      isStreaming: true,
    },
  },
});

export const Loading = meta.story({
  args: {
    role: "assistant",
    content: {
      type: "loading",
    },
  },
});

export const Connecting = meta.story({
  args: {
    role: "assistant",
    content: {
      type: "loading",
      label: "Connecting...",
    },
  },
});

export const FeedbackPopoverInteraction = meta.story({
  name: "(Test) Feedback Popover Interaction",
  args: {
    role: "assistant",
    content: {
      type: "text",
      text: "Langfuse tracks traces, observations, scores, and metadata so teams can debug LLM applications.",
    },
    onSubmitFeedback: fn(),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);

    await userEvent.click(
      await canvas.findByRole("button", { name: "Good response" }),
    );

    const commentInput = await body.findByPlaceholderText(
      "Optional feedback comment",
    );
    await waitFor(() => expect(commentInput).toBeVisible());

    const saveButton = await body.findByRole("button", {
      name: "Save comment",
    });
    await waitFor(() => expect(saveButton).toBeEnabled());
    await userEvent.click(saveButton);

    await waitFor(() => {
      expect(
        body.queryByPlaceholderText("Optional feedback comment"),
      ).not.toBeInTheDocument();
    });
  },
});

export const OptimisticFeedbackInteraction = meta.story({
  name: "(Test) Optimistic Feedback",
  args: {
    role: "assistant",
    content: {
      type: "text",
      text: "Langfuse tracks traces, observations, scores, and metadata so teams can debug LLM applications.",
    },
    onSubmitFeedback: fn(
      () => new Promise<void>((resolve) => setTimeout(resolve, 1_000)),
    ),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const goodResponseButton = await canvas.findByRole("button", {
      name: "Good response",
    });

    await userEvent.click(goodResponseButton);

    expect(goodResponseButton).toHaveAttribute("aria-pressed", "true");
    await expect(
      body.findByPlaceholderText("Optional feedback comment"),
    ).resolves.toBeInTheDocument();
  },
});

export const CopyMessageInteraction = meta.story({
  name: "(Test) Copy Whole Message",
  args: {
    role: "assistant",
    content: {
      type: "text",
      text: "The **error rate** fell by `0.6 pp`.",
    },
    timestamp: storyTimestamp,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const write = spyOn(navigator.clipboard, "write").mockResolvedValue();

    try {
      await userEvent.hover(canvasElement);
      await userEvent.click(
        await canvas.findByRole("button", { name: "Copy message" }),
      );

      await waitFor(() =>
        expect(
          canvas.getByRole("button", { name: "Message copied" }),
        ).toBeVisible(),
      );
      expect(write).toHaveBeenCalledOnce();
    } finally {
      write.mockRestore();
    }
  },
});

export const UserTextWithoutActionsInteraction = meta.story({
  name: "(Test) User Text Without Actions",
  args: {
    role: "user",
    content: {
      type: "text",
      text: "How do I find failed traces from the last 24 hours?",
    },
    timestamp: storyTimestamp,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    expect(
      canvas.queryByRole("button", { name: "Copy message" }),
    ).not.toBeInTheDocument();
    expect(
      canvas.queryByTestId("in-app-agent-message-actions"),
    ).not.toBeInTheDocument();
  },
});

const tableAndCodeMessage = [
  "Proposed metric",
  "",
  "| Priority | Status | Note |",
  "| --- | --- | --- |",
  '| 1 | New | say "hi", please |',
  "| 2 | Open | a\\|b |",
  "",
  "```ts",
  "const bottleneck = 'document-reranking';",
  "```",
].join("\n");

export const TableAndCode = meta.story({
  args: {
    role: "assistant",
    content: {
      type: "text",
      text: tableAndCodeMessage,
    },
    timestamp: storyTimestamp,
    onSubmitFeedback: fn(),
  },
});

export const CopyTableAndCodeInteraction = meta.story({
  name: "(Test) Copy Table And Code",
  args: {
    role: "assistant",
    content: {
      type: "text",
      text: tableAndCodeMessage,
    },
    timestamp: storyTimestamp,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const copy = spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    const csvButton = canvas.getByRole("button", { name: "Copy table as CSV" });
    const markdownButton = canvas.getByRole("button", {
      name: "Copy table as Markdown",
    });
    const codeButton = canvas.getByRole("button", { name: "Copy code" });
    const table = canvas.getByRole("table");
    const codeBlock = canvasElement.querySelector("pre");
    if (!codeBlock) {
      throw new Error("Missing code block");
    }

    try {
      await expect(csvButton).not.toBeVisible();
      await expect(markdownButton).not.toBeVisible();
      await expect(codeButton).not.toBeVisible();

      csvButton.click();
      expect(copy).toHaveBeenLastCalledWith(
        [
          "Priority,Status,Note",
          '1,New,"say ""hi"", please"',
          "2,Open,a|b",
        ].join("\n"),
      );

      markdownButton.click();
      expect(copy).toHaveBeenLastCalledWith(
        [
          "| Priority | Status | Note |",
          "| --- | --- | --- |",
          '| 1 | New | say "hi", please |',
          "| 2 | Open | a\\|b |",
        ].join("\n"),
      );

      codeButton.click();
      expect(copy).toHaveBeenLastCalledWith(
        "const bottleneck = 'document-reranking';\n",
      );

      const block = table.parentElement?.parentElement;
      if (!block) {
        throw new Error("Missing table block");
      }
      const { clipboardData } = copySelectedNode(
        block,
        canvasElement.ownerDocument,
      );
      expect(clipboardData.getData("text/html")).not.toContain("button");
      expect(clipboardData.getData("text/html")).not.toContain(".csv");
      expect(clipboardData.getData("text/html")).not.toContain(".md");
    } finally {
      copy.mockRestore();
    }
  },
});

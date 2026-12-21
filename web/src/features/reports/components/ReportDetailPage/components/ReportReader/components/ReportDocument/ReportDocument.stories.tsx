import { expect, spyOn, userEvent } from "storybook/test";
import preview from "../../../../../../../../../.storybook/preview";
import { type ReportBlock } from "@/src/features/reports/schema";
import { ReportDocument } from "./ReportDocument";

const meta = preview.meta({
  component: ReportDocument,
});

const envSnippet = `# Your LLM API key
OPENAI_API_KEY=your-api-key

# Langfuse credentials
LANGFUSE_SECRET_KEY=sk-lf-...
LANGFUSE_PUBLIC_KEY=pk-lf-...
LANGFUSE_BASE_URL=https://cloud.langfuse.com # EU default; US: https://us.cloud.langfuse.com`;

const codeBlocksDocument = [
  {
    id: "setup-guide",
    schema: "text@1",
    props: {},
    content: [
      {
        type: "heading",
        attrs: { level: 2 },
        content: [{ type: "text", text: "1. Prerequisites" }],
      },
      {
        type: "bullet_list",
        content: [
          {
            type: "list_item",
            content: [
              {
                type: "paragraph",
                content: [
                  { type: "text", text: "A Mastra project. Create one with " },
                  {
                    type: "text",
                    text: "npx create-mastra",
                    marks: [{ type: "code" }],
                  },
                  { type: "text", text: " if needed." },
                ],
              },
            ],
          },
          {
            type: "list_item",
            content: [
              {
                type: "paragraph",
                content: [
                  {
                    type: "text",
                    text: "A Langfuse project and its API keys (Project Settings → API Keys).",
                  },
                ],
              },
            ],
          },
        ],
      },
      {
        type: "heading",
        attrs: { level: 2 },
        content: [{ type: "text", text: "2. Add environment variables" }],
      },
      {
        type: "paragraph",
        content: [
          { type: "text", text: "Add these to " },
          { type: "text", text: ".env", marks: [{ type: "code" }] },
          { type: "text", text: " (or " },
          { type: "text", text: ".env.development", marks: [{ type: "code" }] },
          { type: "text", text: "):" },
        ],
      },
      {
        type: "code_block",
        content: [{ type: "text", text: envSnippet }],
      },
    ],
  },
] satisfies ReportBlock[];

const defaultLinks = {
  reportPath: "/project/project-1/reports/setup-guide",
  documentTitles: {},
};

const defaultCta = {
  halo: {
    status: "ready" as const,
    onPrefill: () => {},
  },
  codingAgent: {
    rememberedTool: null,
    onOpenIn: () => {},
  },
};

const defaultPromptContext = {
  reportId: "setup-guide",
  reportTitle: "Setup guide",
  documentId: "doc-setup-guide",
  revision: 1,
  reportUrl: "https://cloud.langfuse.com/project/project-1/reports/setup-guide",
};

export const CodeBlocks = meta.story({
  args: {
    jsonl: codeBlocksDocument.map((block) => JSON.stringify(block)).join("\n"),
    renderBlock: () => null,
    links: defaultLinks,
    tocIdsByPath: new Map(),
    sectionTargetsRef: { current: new Map() },
    registerSectionTarget: () => () => undefined,
    cta: defaultCta,
    promptContext: defaultPromptContext,
  },
});

export const CopiesCodeBlock = CodeBlocks.extend({
  name: "(Test) Copies code block content",
  play: async ({ canvas }) => {
    const writeText = spyOn(
      navigator.clipboard,
      "writeText",
    ).mockResolvedValue();
    try {
      const copyButton = canvas.getByRole("button", {
        name: "Copy to clipboard",
      });
      copyButton.focus();
      await userEvent.click(copyButton);
      await expect(writeText).toHaveBeenCalledWith(envSnippet);
    } finally {
      writeText.mockRestore();
    }
  },
});

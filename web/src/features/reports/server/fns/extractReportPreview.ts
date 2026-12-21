import {
  MAX_REPORT_NESTING,
  StoredReportBlockSchema,
  type ReportTextNode,
} from "../../schema";
import { assertUnreachable } from "@/src/utils/types";

const MAX_PREVIEW_HEADINGS = 2;
const MAX_HEADING_LENGTH = 80;
const MAX_EXCERPT_LENGTH = 200;

export type ReportListPreview = {
  headings: string[];
  excerpt: string | null;
  includesChart: boolean;
  includesTable: boolean;
  documentCount: number;
  layoutKind: "default" | "inbox";
};

function truncateText(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  const sliced = text.slice(0, maxLength - 1).trimEnd();
  return `${sliced}\u2026`;
}

function extractInlineText(nodes: ReportTextNode[] | undefined): string {
  if (!nodes) return "";
  let result = "";
  for (const node of nodes) {
    if (node.type === "text") {
      result += node.text;
    } else if (node.type === "hard_break") {
      result += " ";
    } else if (node.type === "image" && node.attrs.alt) {
      result += node.attrs.alt;
    }
  }
  return result.replace(/\s+/g, " ").trim();
}

type PreviewCollector = {
  headings: string[];
  excerptParts: string[];
  excerptLength: number;
  includesChart: boolean;
  includesTable: boolean;
};

function collectFromTextNodes(
  nodes: ReportTextNode[],
  collector: PreviewCollector,
) {
  for (const node of nodes) {
    if (node.type === "heading") {
      if (collector.headings.length < MAX_PREVIEW_HEADINGS) {
        const text = extractInlineText(node.content);
        if (text) {
          collector.headings.push(truncateText(text, MAX_HEADING_LENGTH));
        }
      }
      continue;
    }

    if (node.type === "paragraph") {
      if (collector.excerptLength < MAX_EXCERPT_LENGTH + 40) {
        const text = extractInlineText(node.content);
        if (text) {
          collector.excerptParts.push(text);
          collector.excerptLength += text.length + 1;
        }
      }
      continue;
    }

    if (
      node.type === "blockquote" ||
      node.type === "bullet_list" ||
      node.type === "ordered_list" ||
      node.type === "list_item"
    ) {
      collectFromTextNodes(node.content, collector);
    }
  }
}

function collectFromBlock(
  value: unknown,
  depth: number,
  collector: PreviewCollector,
) {
  if (depth > MAX_REPORT_NESTING) return;

  const parsed = StoredReportBlockSchema.safeParse(value);
  if (!parsed.success) return;

  const block = parsed.data;
  if (block.schema === "row@1") {
    for (const child of block.props.children) {
      collectFromBlock(child, depth + 1, collector);
    }
    return;
  }
  if (block.schema === "text@1") {
    collectFromTextNodes(block.content, collector);
    return;
  }
  if (block.schema === "chart@1") {
    collector.includesChart = true;
    return;
  }
  if (block.schema === "table@1") {
    collector.includesTable = true;
    return;
  }
  if (block.schema === "cta@1") {
    return;
  }
  assertUnreachable(block);
}

export function extractReportPreview(params: {
  blocks: unknown;
  layoutKind: "default" | "inbox";
  documentCount: number;
}): ReportListPreview {
  const collector: PreviewCollector = {
    headings: [],
    excerptParts: [],
    excerptLength: 0,
    includesChart: false,
    includesTable: false,
  };

  if (Array.isArray(params.blocks)) {
    for (const block of params.blocks) {
      collectFromBlock(block, 0, collector);
    }
  }

  const joinedExcerpt = collector.excerptParts.join(" ").trim();

  return {
    headings: collector.headings,
    excerpt: joinedExcerpt
      ? truncateText(joinedExcerpt, MAX_EXCERPT_LENGTH)
      : null,
    includesChart: collector.includesChart,
    includesTable: collector.includesTable,
    documentCount: params.documentCount,
    layoutKind: params.layoutKind,
  };
}

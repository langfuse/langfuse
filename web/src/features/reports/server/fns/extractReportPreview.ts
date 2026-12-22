import { MAX_REPORT_NESTING } from "../../schema";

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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function truncateText(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  const sliced = text.slice(0, maxLength - 1).trimEnd();
  return `${sliced}\u2026`;
}

function extractInlineText(nodes: unknown): string {
  if (!Array.isArray(nodes)) return "";
  let result = "";
  for (const node of nodes) {
    if (!isRecord(node) || typeof node.type !== "string") continue;
    if (node.type === "text" && typeof node.text === "string") {
      result += node.text;
    } else if (node.type === "hard_break") {
      result += " ";
    } else if (
      node.type === "image" &&
      isRecord(node.attrs) &&
      typeof node.attrs.alt === "string"
    ) {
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
  nodes: unknown,
  collector: PreviewCollector,
  depth = 0,
) {
  if (!Array.isArray(nodes) || depth > MAX_REPORT_NESTING + 2) return;
  for (const node of nodes) {
    if (!isRecord(node) || typeof node.type !== "string") continue;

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
      collectFromTextNodes(node.content, collector, depth + 1);
    }
  }
}

function collectFromBlock(
  value: unknown,
  depth: number,
  collector: PreviewCollector,
) {
  if (depth > MAX_REPORT_NESTING || !isRecord(value)) return;
  const schema = value.schema;
  if (typeof schema !== "string") return;

  if (schema === "row@1") {
    if (isRecord(value.props) && Array.isArray(value.props.children)) {
      for (const child of value.props.children) {
        collectFromBlock(child, depth + 1, collector);
      }
    }
    return;
  }
  if (schema === "text@1") {
    collectFromTextNodes(value.content, collector);
    return;
  }
  if (schema === "chart@1") {
    collector.includesChart = true;
    return;
  }
  if (schema === "table@1") {
    collector.includesTable = true;
  }
}

export function extractReportPreview(params: {
  blocks: unknown;
  includesChart?: boolean;
  includesTable?: boolean;
  layoutKind: "default" | "inbox";
  documentCount: number;
}): ReportListPreview {
  const collector: PreviewCollector = {
    headings: [],
    excerptParts: [],
    excerptLength: 0,
    includesChart: params.includesChart ?? false,
    includesTable: params.includesTable ?? false,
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

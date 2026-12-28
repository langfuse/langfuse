import { decodeReportBlockLine } from "../../../../../fns/decodeReportBlockLine";
import {
  MAX_REPORT_NESTING,
  StoredReportBlockSchema,
  type ReportTextNode,
} from "../../../../../schema";

type ReportTocHeadingItem = {
  kind: "heading";
  id: string;
  text: string;
  level: 1 | 2 | 3 | 4 | 5 | 6;
  preview: string | null;
};

export type ReportTocCtaItem = {
  kind: "cta";
  id: string;
  text: string;
  actionKind: "halo" | "coding_agent";
  preview: string | null;
};

export type ReportTocItem = ReportTocHeadingItem | ReportTocCtaItem;

export type ExtractedReportToc = {
  items: ReportTocItem[];
  tocIdsByPath: ReadonlyMap<string, string>;
};

type RawTocItem =
  | {
      kind: "heading";
      path: string;
      text: string;
      level: ReportTocHeadingItem["level"];
      preview: string | null;
    }
  | {
      kind: "cta";
      path: string;
      blockId: string;
      text: string;
      actionKind: ReportTocCtaItem["actionKind"];
      preview: string | null;
    };

const MAX_PREVIEW_LENGTH = 180;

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

function extractBlockPreview(node: ReportTextNode): string | null {
  if (node.type === "heading" || node.type === "horizontal_rule") return null;

  const extractText = (current: ReportTextNode): string => {
    if (current.type === "paragraph" || current.type === "code_block") {
      return extractInlineText(current.content);
    }
    if (
      current.type === "blockquote" ||
      current.type === "bullet_list" ||
      current.type === "ordered_list" ||
      current.type === "list_item"
    ) {
      return current.content.map(extractText).filter(Boolean).join(" ");
    }
    return "";
  };

  const text = extractText(node).replace(/\s+/g, " ").trim();
  if (!text) return null;
  if (text.length <= MAX_PREVIEW_LENGTH) return text;
  return `${text.slice(0, MAX_PREVIEW_LENGTH).trimEnd()}…`;
}

function createHeadingSlug(text: string, fallbackIndex: number): string {
  const slug = text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || String(fallbackIndex);
}

function collectItemsFromNodes(
  nodes: ReportTextNode[],
  pathPrefix: string,
): RawTocItem[] {
  const results: RawTocItem[] = [];
  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[index];
    const nodePath = `${pathPrefix}.${index}`;
    if (node.type === "heading") {
      const text = extractInlineText(node.content);
      if (!text) continue;
      const nextNode = nodes[index + 1];
      results.push({
        kind: "heading",
        path: nodePath,
        text,
        level: node.attrs.level as ReportTocHeadingItem["level"],
        preview: nextNode ? extractBlockPreview(nextNode) : null,
      });
      continue;
    }
    if (
      node.type === "blockquote" ||
      node.type === "bullet_list" ||
      node.type === "ordered_list" ||
      node.type === "list_item"
    ) {
      results.push(...collectItemsFromNodes(node.content, nodePath));
    }
  }
  return results;
}

function collectItemsFromBlock(
  value: unknown,
  blockPath: string,
  depth: number,
): RawTocItem[] {
  if (depth > MAX_REPORT_NESTING) return [];
  const rowChildren =
    typeof value === "object" &&
    value !== null &&
    "schema" in value &&
    value.schema === "row@1" &&
    "props" in value &&
    typeof value.props === "object" &&
    value.props !== null &&
    "children" in value.props &&
    Array.isArray(value.props.children)
      ? value.props.children
      : undefined;

  if (rowChildren) {
    return rowChildren.flatMap((child, index) =>
      collectItemsFromBlock(child, `${blockPath}.${index}`, depth + 1),
    );
  }

  const parsed = StoredReportBlockSchema.safeParse(value);
  if (!parsed.success) return [];

  if (parsed.data.schema === "text@1") {
    return collectItemsFromNodes(parsed.data.content, blockPath);
  }

  if (depth === 0 && parsed.data.schema === "cta@1") {
    return [
      {
        kind: "cta",
        path: blockPath,
        blockId: parsed.data.id,
        text: parsed.data.props.title,
        actionKind: parsed.data.props.action.kind,
        preview: parsed.data.props.description ?? null,
      },
    ];
  }

  return [];
}

export function extractReportTocItems(jsonl: string): ExtractedReportToc {
  const rawItems = jsonl.split("\n").flatMap((line, index) => {
    const decoded = decodeReportBlockLine(line);
    if (decoded.kind !== "decoded") return [];
    return collectItemsFromBlock(decoded.value, String(index), 0);
  });

  const items: ReportTocItem[] = [];
  const tocIdsByPath = new Map<string, string>();
  const usedIds = new Set<string>();

  for (const rawItem of rawItems) {
    const baseId =
      rawItem.kind === "heading"
        ? `report-heading-${createHeadingSlug(rawItem.text, items.length + 1)}`
        : rawItem.blockId;
    let id = baseId;
    let suffix = 2;
    while (usedIds.has(id)) {
      id = `${baseId}-${suffix}`;
      suffix += 1;
    }
    usedIds.add(id);

    if (rawItem.kind === "heading") {
      items.push({
        kind: "heading",
        id,
        text: rawItem.text,
        level: rawItem.level,
        preview: rawItem.preview,
      });
    } else {
      items.push({
        kind: "cta",
        id,
        text: rawItem.text,
        actionKind: rawItem.actionKind,
        preview: rawItem.preview,
      });
    }
    tocIdsByPath.set(rawItem.path, id);
  }

  return { items, tocIdsByPath };
}

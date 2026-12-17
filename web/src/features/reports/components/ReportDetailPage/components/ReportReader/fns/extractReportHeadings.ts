import { decodeReportBlockLine } from "../../../../../fns/decodeReportBlockLine";
import {
  MAX_REPORT_NESTING,
  StoredReportBlockSchema,
  type ReportTextNode,
} from "../../../../../schema";

export type ReportHeading = {
  id: string;
  text: string;
  level: 1 | 2 | 3 | 4 | 5 | 6;
};

export type ExtractedReportHeadings = {
  headings: ReportHeading[];
  headingIdsByPath: ReadonlyMap<string, string>;
};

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

function createHeadingSlug(text: string, fallbackIndex: number): string {
  const slug = text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || String(fallbackIndex);
}

function collectHeadingsFromNodes(
  nodes: ReportTextNode[],
  pathPrefix: string,
  headings: ReportHeading[],
  headingIdsByPath: Map<string, string>,
  usedIds: Set<string>,
) {
  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[index];
    const nodePath = `${pathPrefix}.${index}`;
    if (node.type === "heading") {
      const text = extractInlineText(node.content);
      if (!text) continue;
      const baseId = `report-heading-${createHeadingSlug(text, headings.length + 1)}`;
      let id = baseId;
      let suffix = 2;
      while (usedIds.has(id)) {
        id = `${baseId}-${suffix}`;
        suffix += 1;
      }
      usedIds.add(id);
      headings.push({
        id,
        text,
        level: node.attrs.level as ReportHeading["level"],
      });
      headingIdsByPath.set(nodePath, id);
      continue;
    }
    if (
      node.type === "blockquote" ||
      node.type === "bullet_list" ||
      node.type === "ordered_list" ||
      node.type === "list_item"
    ) {
      collectHeadingsFromNodes(
        node.content,
        nodePath,
        headings,
        headingIdsByPath,
        usedIds,
      );
    }
  }
}

function collectHeadingsFromBlock(
  value: unknown,
  blockPath: string,
  depth: number,
  headings: ReportHeading[],
  headingIdsByPath: Map<string, string>,
  usedIds: Set<string>,
) {
  if (depth > MAX_REPORT_NESTING) return;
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
    for (let index = 0; index < rowChildren.length; index++) {
      collectHeadingsFromBlock(
        rowChildren[index],
        `${blockPath}.${index}`,
        depth + 1,
        headings,
        headingIdsByPath,
        usedIds,
      );
    }
    return;
  }

  const parsed = StoredReportBlockSchema.safeParse(value);
  if (!parsed.success || parsed.data.schema !== "text@1") return;

  collectHeadingsFromNodes(
    parsed.data.content,
    blockPath,
    headings,
    headingIdsByPath,
    usedIds,
  );
}

export function extractReportHeadings(jsonl: string): ExtractedReportHeadings {
  const headings: ReportHeading[] = [];
  const headingIdsByPath = new Map<string, string>();
  const usedIds = new Set<string>();

  const lines = jsonl.split("\n");
  for (let index = 0; index < lines.length; index++) {
    const decoded = decodeReportBlockLine(lines[index]);
    if (decoded.kind !== "decoded") continue;
    collectHeadingsFromBlock(
      decoded.value,
      String(index),
      0,
      headings,
      headingIdsByPath,
      usedIds,
    );
  }

  return { headings, headingIdsByPath };
}

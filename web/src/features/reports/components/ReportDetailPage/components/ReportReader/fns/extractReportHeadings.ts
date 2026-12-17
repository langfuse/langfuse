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

type RawHeading = {
  path: string;
  text: string;
  level: ReportHeading["level"];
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
): RawHeading[] {
  const results: RawHeading[] = [];
  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[index];
    const nodePath = `${pathPrefix}.${index}`;
    if (node.type === "heading") {
      const text = extractInlineText(node.content);
      if (!text) continue;
      results.push({
        path: nodePath,
        text,
        level: node.attrs.level as ReportHeading["level"],
      });
      continue;
    }
    if (
      node.type === "blockquote" ||
      node.type === "bullet_list" ||
      node.type === "ordered_list" ||
      node.type === "list_item"
    ) {
      results.push(...collectHeadingsFromNodes(node.content, nodePath));
    }
  }
  return results;
}

function collectHeadingsFromBlock(
  value: unknown,
  blockPath: string,
  depth: number,
): RawHeading[] {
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
      collectHeadingsFromBlock(child, `${blockPath}.${index}`, depth + 1),
    );
  }

  const parsed = StoredReportBlockSchema.safeParse(value);
  if (!parsed.success || parsed.data.schema !== "text@1") return [];

  return collectHeadingsFromNodes(parsed.data.content, blockPath);
}

export function extractReportHeadings(jsonl: string): ExtractedReportHeadings {
  const rawHeadings = jsonl.split("\n").flatMap((line, index) => {
    const decoded = decodeReportBlockLine(line);
    if (decoded.kind !== "decoded") return [];
    return collectHeadingsFromBlock(decoded.value, String(index), 0);
  });

  const headings: ReportHeading[] = [];
  const headingIdsByPath = new Map<string, string>();
  const usedIds = new Set<string>();

  for (const rawHeading of rawHeadings) {
    const baseId = `report-heading-${createHeadingSlug(rawHeading.text, headings.length + 1)}`;
    let id = baseId;
    let suffix = 2;
    while (usedIds.has(id)) {
      id = `${baseId}-${suffix}`;
      suffix += 1;
    }
    usedIds.add(id);
    headings.push({
      id,
      text: rawHeading.text,
      level: rawHeading.level,
    });
    headingIdsByPath.set(rawHeading.path, id);
  }

  return { headings, headingIdsByPath };
}

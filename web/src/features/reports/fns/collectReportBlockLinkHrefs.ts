import { type ReportBlock, type ReportTextNode } from "../schema";

function collectTextNodeLinkHrefs(nodes: ReportTextNode[]): string[] {
  const hrefs: string[] = [];
  const visit = (node: ReportTextNode) => {
    if (node.type === "text" && node.marks) {
      for (const mark of node.marks) {
        if (mark.type === "link") hrefs.push(mark.attrs.href);
      }
      return;
    }
    if ("content" in node && node.content) {
      for (const child of node.content) visit(child);
    }
  };
  for (const node of nodes) visit(node);
  return hrefs;
}

export function collectReportBlockLinkHrefs(
  blocks: ReportBlock[],
): Array<{ blockId: string; href: string }> {
  const links: Array<{ blockId: string; href: string }> = [];
  const visit = (block: ReportBlock) => {
    if (block.schema === "row@1") {
      for (const child of block.props.children) visit(child);
      return;
    }
    if (block.schema === "text@1") {
      for (const href of collectTextNodeLinkHrefs(block.content)) {
        links.push({ blockId: block.id, href });
      }
    }
  };
  for (const block of blocks) visit(block);
  return links;
}

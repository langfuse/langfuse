import { RESOURCE_CATALOG } from "../data/resources";
import { type RequestSelection } from "./ViewPartPicker";
import {
  acceptsDataInput,
  type BlockKind,
  type ViewBlock,
  type ViewDefinition,
  type ViewPage,
  type ViewRequest,
  type ViewTab,
  type ViewTransform,
} from "@/src/features/views/definition/schema";
import { BLOCK_CATALOG } from "@/src/features/views/catalog";

function uniqueId(base: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const root = base.replace(/[^a-z0-9_]/g, "_").replace(/^[^a-z]+/, "") || "x";
  if (!used.has(root)) return root.slice(0, 40);
  for (let index = 2; ; index++) {
    const candidate = `${root.slice(0, 36)}_${index}`;
    if (!used.has(candidate)) return candidate;
  }
}

export function updatePage(
  definition: ViewDefinition,
  pageId: string,
  update: (page: ViewPage) => ViewPage,
): ViewDefinition {
  return {
    ...definition,
    pages: definition.pages.map((page) =>
      page.id === pageId ? update(page) : page,
    ),
  };
}

export function updateTab(
  page: ViewPage,
  tabId: string,
  update: (tab: ViewTab) => ViewTab,
): ViewPage {
  return {
    ...page,
    tabs: page.tabs.map((tab) => (tab.id === tabId ? update(tab) : tab)),
  };
}

export function findBlock(
  page: ViewPage,
  blockId: string | null,
): { tab: ViewTab; block: ViewBlock } | null {
  if (!blockId) return null;
  for (const tab of page.tabs) {
    const block = tab.blocks.find((candidate) => candidate.id === blockId);
    if (block) return { tab, block };
  }
  return null;
}

export function updateBlock(
  page: ViewPage,
  blockId: string,
  update: (block: ViewBlock) => ViewBlock,
): ViewPage {
  return {
    ...page,
    tabs: page.tabs.map((tab) => ({
      ...tab,
      blocks: tab.blocks.map((block) =>
        block.id === blockId ? update(block) : block,
      ),
    })),
  };
}

export function updateNode(
  page: ViewPage,
  nodeId: string,
  update: {
    request?: (request: ViewRequest) => ViewRequest;
    transform?: (transform: ViewTransform) => ViewTransform;
  },
): ViewPage {
  return {
    ...page,
    requests: page.requests.map((request) =>
      request.id === nodeId && update.request
        ? update.request(request)
        : request,
    ),
    transforms: page.transforms.map((transform) =>
      transform.id === nodeId && update.transform
        ? update.transform(transform)
        : transform,
    ),
  };
}

function allBlockIds(page: ViewPage) {
  return page.tabs.flatMap((tab) => tab.blocks.map((block) => block.id));
}

function dataIds(page: ViewPage) {
  return [...page.requests, ...page.transforms].map((node) => node.id);
}

/** A new block in the catalog's default size, below everything else. */
export function newBlock(
  page: ViewPage,
  tab: ViewTab,
  kind: BlockKind,
): ViewBlock {
  const { w, h } = BLOCK_CATALOG[kind].defaultSize;
  const id = uniqueId(kind.toLowerCase(), allBlockIds(page));
  const y = tab.blocks.reduce(
    (bottom, block) => Math.max(bottom, block.layout.y + block.layout.h),
    0,
  );
  const layout = { x: 0, y, w, h };
  const input = page.transforms.at(-1)?.id ?? page.requests[0]?.id ?? "";
  switch (kind) {
    case "chart":
      return {
        id,
        kind,
        layout,
        title: "New chart",
        input,
        chartType: "VERTICAL_BAR",
        y: "value",
        unit: "none",
      };
    case "filter":
      return { id, kind, layout, title: "Filters", defaultFilters: [] };
    case "markdown":
      return { id, kind, layout, title: "", content: "" };
    case "cards":
      return {
        id,
        kind,
        layout,
        title: "New cards",
        input,
        titleColumn: "name",
        stats: [],
      };
    case "table":
      return {
        id,
        kind,
        layout,
        title: "New table",
        input,
        columns: [{ column: "name", label: "Name", unit: "none" }],
      };
    case "eventsTable":
      return { id, kind, layout, title: "Observations", filters: [] };
    case "trace":
      return {
        id,
        kind,
        layout,
        title: "Trace",
        traceId: page.param ? `{{${page.param.name}}}` : "",
      };
  }
}

export function newRequest(
  page: ViewPage,
  selection: RequestSelection,
): ViewRequest {
  const { kind } = selection;
  const id = uniqueId(kind, dataIds(page));
  if (kind === "resource")
    return {
      id,
      kind,
      label: RESOURCE_CATALOG[selection.resource].label,
      resource: selection.resource,
      limit: Math.min(50, RESOURCE_CATALOG[selection.resource].maxLimit),
    };
  if (kind === "sample")
    return {
      id,
      kind,
      label: "Sample data",
      dataset: "quality_catalog",
      filters: [],
    };
  if (kind === "metrics")
    return {
      id,
      kind,
      label: "New metrics query",
      view: "observations",
      metrics: [{ measure: "count", aggregation: "count", as: "value" }],
      dimensions: ["name"],
      timeSeries: false,
      filters: [],
    };
  if (kind === "observations")
    return {
      id,
      kind,
      label: "New observation list",
      filters: [],
      limit: 20,
    };
  return {
    id,
    kind,
    label: "New trace",
    traceId: page.param ? `{{${page.param.name}}}` : "",
  };
}

/** Adds a request while configuring a widget's data source. */
export function addRequestForBlock(
  page: ViewPage,
  blockId: string,
  selection: RequestSelection,
): { page: ViewPage; request: ViewRequest } {
  const request = newRequest(page, selection);
  return {
    page: updateBlock(
      { ...page, requests: [...page.requests, request] },
      blockId,
      (block) =>
        acceptsDataInput(block) ? { ...block, input: request.id } : block,
    ),
    request,
  };
}

export function newTransform(
  page: ViewPage,
  kind: ViewTransform["kind"],
): ViewTransform {
  const id = uniqueId(kind, dataIds(page));
  const nodes = dataIds(page);
  if (kind === "join")
    return {
      id,
      kind,
      label: "New join",
      left: nodes[0] ?? "",
      right: nodes[1] ?? nodes[0] ?? "",
      on: "name",
    };
  return {
    id,
    kind,
    label: "New compute",
    input: nodes.at(-1) ?? "",
    columns: [],
  };
}

/** Removing a data node also removes the transforms that read it. */
export function removeNode(page: ViewPage, nodeId: string): ViewPage {
  const removed = new Set([nodeId]);
  const transforms: ViewTransform[] = [];
  for (const transform of page.transforms) {
    if (removed.has(transform.id)) continue;
    const inputs =
      transform.kind === "join"
        ? [transform.left, transform.right]
        : [transform.input];
    if (inputs.some((input) => removed.has(input))) {
      removed.add(transform.id);
      continue;
    }
    transforms.push(transform);
  }
  return {
    ...page,
    requests: page.requests.filter((request) => !removed.has(request.id)),
    transforms,
  };
}

export function newPage(definition: ViewDefinition): ViewPage {
  const id = uniqueId(
    "page",
    definition.pages.map((page) => page.id),
  );
  const slugs = new Set(definition.pages.map((page) => page.slug));
  let slug = "page";
  for (let index = 2; slugs.has(slug); index++) slug = `page-${index}`;
  return {
    id,
    title: "New page",
    slug,
    requests: [],
    transforms: [],
    tabs: [{ id: "main", title: "Main", blocks: [] }],
  };
}

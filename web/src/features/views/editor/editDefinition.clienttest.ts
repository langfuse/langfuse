import { viewTemplate } from "@/src/features/views/definition/templates";
import {
  addRequestForBlock,
  newBlock,
} from "@/src/features/views/editor/editDefinition";
import {
  connectPatch,
  connectionError,
  disconnectPatch,
} from "./patchConnections";

describe("view editing", () => {
  it("patches request output into Markdown while rejecting feedback cycles", () => {
    const page = viewTemplate("agents").pages[0]!;
    const tab = page.tabs[0]!;
    const markdown = newBlock(page, tab, "markdown");
    const initial = {
      ...page,
      tabs: [{ ...tab, blocks: [...tab.blocks, markdown] }],
    };
    const connected = connectPatch(initial, {
      sourceId: "agents",
      targetId: `block:${markdown.id}`,
      port: "input",
    });
    expect(connected.tabs[0]!.blocks.at(-1)).toMatchObject({ input: "agents" });
    expect(
      connectionError(initial, {
        sourceId: "agent_stats",
        targetId: "agents_with_errors",
        port: "left",
      }),
    ).toBeDefined();
    expect(initial.tabs[0]!.blocks.at(-1)).not.toHaveProperty("input");
  });
  it("keeps filter cables typed and disconnects only their target", () => {
    const page = viewTemplate("agents").pages[0]!;
    const tab = page.tabs[0]!;
    const filter = newBlock(page, tab, "filter");
    const initial = {
      ...page,
      tabs: [{ ...tab, blocks: [...tab.blocks, filter] }],
    };
    const cable = {
      sourceId: `block:${filter.id}`,
      targetId: "agents",
      port: "filters" as const,
    };
    expect(
      connectionError(initial, { ...cable, sourceId: "agents" }),
    ).toBeDefined();
    expect(
      connectionError(initial, {
        ...cable,
        targetId: "block:agents",
        port: "input",
      }),
    ).toBeDefined();
    const connected = connectPatch(initial, cable);
    expect(connected.requests[0]).toMatchObject({ filterSource: filter.id });
    expect(connected.requests.slice(1)).toEqual(page.requests.slice(1));
    expect(disconnectPatch(connected, cable).requests[0]).not.toHaveProperty(
      "filterSource",
      filter.id,
    );
  });

  it("connects the selected project API without changing other widget connections", () => {
    const page = viewTemplate("agents").pages[0]!;
    const tab = page.tabs[0]!;
    const block = newBlock(page, tab, "chart");
    const initial = {
      ...page,
      tabs: [{ ...tab, blocks: [...tab.blocks, block] }],
    };

    const created = addRequestForBlock(initial, block.id, {
      kind: "resource",
      resource: "prompts",
    });

    expect(created.page.requests.at(-1)).toEqual(created.request);
    expect(created.request).toMatchObject({
      kind: "resource",
      resource: "prompts",
      label: "Prompts",
    });
    expect(created.page.tabs[0]!.blocks.at(-1)).toMatchObject({
      id: block.id,
      input: created.request.id,
    });
    expect(created.page.tabs[0]!.blocks.slice(0, -1)).toEqual(tab.blocks);
    expect(initial.tabs[0]!.blocks.at(-1)).toEqual(block);
  });
});

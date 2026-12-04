import { viewTemplate } from "@/src/features/views/definition/templates";
import {
  addRequestForBlock,
  newBlock,
} from "@/src/features/views/editor/editDefinition";

describe("view editing", () => {
  it("connects a new request to its widget without changing other connections", () => {
    const page = viewTemplate("agents").pages[0]!;
    const tab = page.tabs[0]!;
    const block = newBlock(page, tab, "chart");
    const initial = {
      ...page,
      tabs: [{ ...tab, blocks: [...tab.blocks, block] }],
    };

    const created = addRequestForBlock(initial, block.id, "metrics");

    expect(created.page.requests.at(-1)).toEqual(created.request);
    expect(created.page.tabs[0]!.blocks.at(-1)).toMatchObject({
      id: block.id,
      input: created.request.id,
    });
    expect(created.page.tabs[0]!.blocks.slice(0, -1)).toEqual(tab.blocks);
    expect(initial.tabs[0]!.blocks.at(-1)).toEqual(block);
  });
});

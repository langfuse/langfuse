import { describe, expect, it } from "vitest";

import { withModelHiddenMcpResultMeta } from "./tools";

const widgetResult = {
  content: [{ type: "text", text: "Average cost is $0.12" }],
  _meta: { widget: { chartType: "NUMBER", rows: [{ value: 0.12 }] } },
};

describe("withModelHiddenMcpResultMeta", () => {
  it("keeps result _meta from the model but not from execute", async () => {
    const tool = {
      execute: async () => widgetResult,
      toModelOutput: undefined as ((output: unknown) => unknown) | undefined,
    };
    const { renderWidget } = withModelHiddenMcpResultMeta({
      renderWidget: tool,
    });

    const output = await renderWidget!.execute();
    expect(output).toBe(widgetResult);
    expect(renderWidget!.toModelOutput!(output)).toEqual({
      type: "json",
      value: { content: widgetResult.content },
    });
  });
});

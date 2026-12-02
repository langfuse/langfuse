// @vitest-environment node

import { describe, expect, it } from "vitest";

import { getGatewayModelApiFormats } from "@/src/features/ai-gateway/fns/getGatewayModelApiFormats";

describe("getGatewayModelApiFormats", () => {
  it("does not guess formats for an unreported model on a custom OpenAI base URL", () => {
    expect(
      getGatewayModelApiFormats("OPENAI", "bge-m3", undefined, true),
    ).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";

import { normalizeSpanIO } from "../../../parser";
import {
  aiSdkLegacyMimeTypeFixtures,
  aiSdkResultTextFixtures,
  capturedTraceFixtures,
  documentedPromptFixtures,
  vercelAiSdkMixedToolMessagesFixture,
  vercelAiSdkOutputToolCallFixture,
} from "./__tests__/fixtures";

describe("AI SDK normalized I/O", () => {
  it.each([
    ...capturedTraceFixtures,
    ...documentedPromptFixtures,
    ...aiSdkResultTextFixtures,
    ...aiSdkLegacyMimeTypeFixtures,
    vercelAiSdkMixedToolMessagesFixture,
    vercelAiSdkOutputToolCallFixture,
  ])("$name", ({ spanIO, expected }) => {
    expect(normalizeSpanIO(spanIO)).toEqual({
      ...expected,
      span: spanIO,
    });
  });
});

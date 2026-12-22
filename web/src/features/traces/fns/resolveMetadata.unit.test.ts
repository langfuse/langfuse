import { describe, expect, it } from "vitest";

import { resolveEvalExecutionMetadata } from "./resolveMetadata";

describe("resolveEvalExecutionMetadata", () => {
  it("resolves the target session id from serialized observation metadata", () => {
    expect(
      resolveEvalExecutionMetadata(
        JSON.stringify({ target_session_id: "session-1" }),
      ),
    ).toEqual({ targetTraceId: null, targetSessionId: "session-1" });
  });
});

import { describe, expect, it } from "vitest";

import { assertMcpIngestionAllowed } from "@/src/features/mcp/core/ingestion-suspension";
import { type ServerContext } from "@/src/features/mcp/types";

const context = {
  orgId: "org_1",
  apiKeyId: "key_1",
  publicKey: "pk-lf-1",
} as ServerContext;

describe("assertMcpIngestionAllowed", () => {
  it("allows writes when no monthly cap suspends ingestion", () => {
    expect(() => assertMcpIngestionAllowed(context)).not.toThrow();
  });

  it("rejects writes naming the monthly cap while it suspends ingestion", () => {
    expect(() =>
      assertMcpIngestionAllowed({
        ...context,
        ingestionSuspension: { monthlyIngestionLimit: 100_000 },
      }),
    ).toThrow(
      "Monthly ingestion cap of 100,000 units reached for this organization",
    );
  });
});

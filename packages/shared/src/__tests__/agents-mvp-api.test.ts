import { describe, expect, it } from "vitest";
import { agentsMvpApiScenario } from "../../scripts/seeder/scenarios/agents-mvp-api";
import { type ScenarioContext } from "../../scripts/seeder/scenarios/types";

const context: ScenarioContext = {
  projectId: "7a88fb47-b4e2-43b8-a06c-a5ce950dc53a",
  environment: "default",
  seed: 42,
  idPrefix: "agents-api-check",
  dryRun: true,
  baseUrl: "http://localhost:3000",
  log: () => {},
};
const params = { days: 1, "extra-agents": 0, v4: true };

describe("public Agents preview seed", () => {
  it("rejects non-preview destinations and URL credentials before issuing requests", async () => {
    for (const baseUrl of [
      "http://127.0.0.1:3000",
      "http://[::1]",
      "http://169.254.169.254",
      "https://10.0.0.1",
      "https://cloud.langfuse.com",
      "https://pr-123.preview.langfuse.com.evil.example",
      "http://pr-123.preview.langfuse.com",
      "https://user:password@pr-123.preview.langfuse.com",
      "https://pr-123.preview.langfuse.com:444",
      "https://pr-123.preview.langfuse.com/project/other",
    ])
      await expect(
        agentsMvpApiScenario.run(context, { ...params, "base-url": baseUrl }),
      ).rejects.toThrow();
  });

  it("builds ingestion-schema-valid fixtures without writing and preserves deterministic focused links", async () => {
    const result = await agentsMvpApiScenario.run(context, {
      ...params,
      "base-url": "https://pr-123.preview.langfuse.com",
    });
    expect(result).toMatchObject({
      target: "api",
      dryRun: true,
      counts: {
        traces: 9,
        observations: 41,
        events: 50,
        ingestionEvents: 50,
        splitAliasRows: 6,
        overlappingRows: 2,
        conflictingRows: 1,
        unknownPriceRows: 2,
        zeroPriceRows: 2,
      },
      verified: {},
    });
    expect(result.links).toContain(
      "https://pr-123.preview.langfuse.com/project/7a88fb47-b4e2-43b8-a06c-a5ce950dc53a/agents?agent=Policy%20desk",
    );
    expect(
      result.links.some((link) =>
        link.includes("&observation=agents-api-check-d0-nested-researcher"),
      ),
    ).toBe(true);
  });
});

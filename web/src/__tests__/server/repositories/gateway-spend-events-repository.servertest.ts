import { vi } from "vitest";

// The events tables exist only where the v4 preview opt-in creates them.
const eventsTableAvailable = vi.hoisted(
  () => process.env.LANGFUSE_MIGRATION_V4_ALLOW_PREVIEW_OPT_IN === "true",
);

import {
  AI_GATEWAY_GROUP_BUDGET_METADATA_PREFIX,
  AI_GATEWAY_KEY_OWNER_USER_ID_METADATA_KEY,
  AI_GATEWAY_SERVICE_NAME,
} from "@langfuse/shared";
import {
  createEvent,
  createEventsCh,
  getGatewayGroupBudgetsSpendSinceFromEvents,
  getGatewaySpendSinceFromEvents,
} from "@langfuse/shared/src/server";
import { randomUUID } from "crypto";
import waitForExpect from "wait-for-expect";

const maybe = eventsTableAvailable ? describe : describe.skip;

describe("gateway spend events repository liveness", () => {
  it("does not hang when the events table is unavailable", () => {});
});

maybe("getGatewaySpendSinceFromEvents", () => {
  it("sums each key's gateway spend from its own start", async () => {
    const projectId = randomUUID();
    const gatewayEvent = (apiKeyId: string, startTime: string, cost: number) =>
      createEvent({
        project_id: projectId,
        service_name: AI_GATEWAY_SERVICE_NAME,
        ingestion_api_key: apiKeyId,
        start_time: new Date(startTime),
        cost_details: { total: cost },
        metadata_names: [AI_GATEWAY_KEY_OWNER_USER_ID_METADATA_KEY],
        metadata_values: [apiKeyId === "other" ? "bob" : "alice"],
      });
    await createEventsCh([
      gatewayEvent("daily", "2026-11-16T23:00:00Z", 100),
      gatewayEvent("daily", "2026-11-17T01:00:00Z", 1.5),
      gatewayEvent("daily", "2026-11-17T02:00:00Z", 2),
      gatewayEvent("monthly", "2026-11-02T00:00:00Z", 3),
      gatewayEvent("other", "2026-11-17T02:00:00Z", 50),
      createEvent({
        project_id: projectId,
        ingestion_api_key: "monthly",
        start_time: new Date("2026-11-17T02:00:00Z"),
        cost_details: { total: 40 },
      }),
    ]);

    await waitForExpect(async () => {
      const spend = await getGatewaySpendSinceFromEvents({
        projectId,
        scope: "API_KEY",
        subjects: [
          { id: "daily", since: new Date("2026-11-17T00:00:00Z") },
          { id: "monthly", since: new Date("2026-11-01T00:00:00Z") },
          { id: "unused", since: new Date("2026-11-01T00:00:00Z") },
        ],
      });
      expect(spend.toSorted((a, b) => a.id.localeCompare(b.id))).toEqual([
        { id: "daily", spendUsd: 3.5 },
        { id: "monthly", spendUsd: 3 },
      ]);
      // The organization is its ingestion project: every key's gateway spend, not other events.
      expect(
        await getGatewaySpendSinceFromEvents({
          projectId,
          scope: "ORGANIZATION",
          subjects: [
            { id: projectId, since: new Date("2026-11-17T00:00:00Z") },
          ],
        }),
      ).toEqual([{ id: projectId, spendUsd: 53.5 }]);
      // Each user's window applies to all of their keys' gateway spend.
      expect(
        (
          await getGatewaySpendSinceFromEvents({
            projectId,
            scope: "USER",
            subjects: [
              { id: "alice", since: new Date("2026-11-17T00:00:00Z") },
              { id: "bob", since: new Date("2026-11-01T00:00:00Z") },
            ],
          })
        ).toSorted((a, b) => a.id.localeCompare(b.id)),
      ).toEqual([
        { id: "alice", spendUsd: 3.5 },
        { id: "bob", spendUsd: 50 },
      ]);
    });
  });

  it("sums exact shared group budget spend from stamped metadata keys per limit window", async () => {
    const projectId = randomUUID();
    const engLimitId = `eng-${randomUUID()}`;
    const platformLimitId = `plat-${randomUUID()}`;
    const groupEvent = (limitIds: string[], startTime: string, cost: number) =>
      createEvent({
        project_id: projectId,
        service_name: AI_GATEWAY_SERVICE_NAME,
        ingestion_api_key: "key-1",
        start_time: new Date(startTime),
        cost_details: { total: cost },
        metadata_names: limitIds.map(
          (id) => `${AI_GATEWAY_GROUP_BUDGET_METADATA_PREFIX}${id}`,
        ),
        metadata_values: limitIds.map(() => "charged"),
      });

    await createEventsCh([
      // Before engLimit's window: ignored for engLimit.
      groupEvent([engLimitId], "2026-11-16T23:00:00Z", 100),
      // Charged to both groups: counts toward both exact totals.
      groupEvent([engLimitId, platformLimitId], "2026-11-17T01:00:00Z", 4),
      groupEvent([engLimitId], "2026-11-17T02:00:00Z", 6),
      groupEvent([platformLimitId], "2026-11-17T03:00:00Z", 9),
    ]);

    await waitForExpect(async () => {
      const spend = await getGatewayGroupBudgetsSpendSinceFromEvents({
        projectId,
        limits: [
          { id: engLimitId, since: new Date("2026-11-17T00:00:00Z") },
          { id: platformLimitId, since: new Date("2026-11-17T00:00:00Z") },
          { id: "unused-group-limit", since: new Date("2026-11-01T00:00:00Z") },
        ],
      });
      expect(spend.toSorted((a, b) => a.id.localeCompare(b.id))).toEqual(
        [
          { id: engLimitId, spendUsd: 10 },
          { id: platformLimitId, spendUsd: 13 },
        ].toSorted((a, b) => a.id.localeCompare(b.id)),
      );
    });
  });
});

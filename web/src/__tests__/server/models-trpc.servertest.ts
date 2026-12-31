import type { Session } from "next-auth";
import { randomUUID } from "crypto";
import { describe, expect, it } from "vitest";
import { prisma } from "@langfuse/shared/src/db";
import { appRouter } from "@/src/server/api/root";
import { createInnerTRPCContext } from "@/src/server/api/trpc";
import { env } from "@/src/env.mjs";
import {
  createOrgProjectAndApiKey,
  createEvent,
  createEventsCh,
} from "@langfuse/shared/src/server";
import { createSession } from "@/src/__tests__/fixtures/session-factory";

const createCaller = async () => {
  const { project, org } = await createOrgProjectAndApiKey({ plan: "Team" });
  const session: Session = createSession({
    user: { id: `user-${randomUUID()}`, name: "Models Test User" },
    organizations: [
      {
        id: org.id,
        role: "OWNER",
        name: org.name,
        plan: "cloud:team",
        projects: [
          {
            id: project.id,
            role: "ADMIN",
            name: project.name,
            hasTraces: true,
          },
        ],
      },
    ],
  });

  const ctx = createInnerTRPCContext({ session, headers: {} });
  return {
    projectId: project.id,
    caller: appRouter.createCaller({ ...ctx, prisma }),
  };
};

describe("models tRPC router", () => {
  it("reports recent generations in this project in events-only mode", async () => {
    const { projectId, caller } = await createCaller();
    const modelId = randomUUID();
    const staleId = randomUUID();
    const now = Date.now();
    const latest = new Date(now - 60_000);
    const event = (overrides: Parameters<typeof createEvent>[0]) => {
      const id = randomUUID();
      return createEvent({
        id,
        span_id: id,
        trace_id: randomUUID(),
        project_id: projectId,
        model_id: modelId,
        type: "GENERATION",
        start_time: now,
        ...overrides,
      });
    };

    await createEventsCh([
      event({ start_time: now - 120_000 }),
      event({ start_time: latest }),
      event({ type: "SPAN" }),
      event({ is_deleted: 1 }),
      event({ project_id: randomUUID() }),
      event({ model_id: randomUUID() }),
      event({ model_id: staleId, start_time: now - 8 * 86_400_000 }),
    ]);

    const mode = env.LANGFUSE_MIGRATION_V4_WRITE_MODE;
    try {
      Object.assign(env, { LANGFUSE_MIGRATION_V4_WRITE_MODE: "events_only" });
      const result = await caller.models.lastUsedByModelIds({
        projectId,
        modelIds: [modelId, staleId],
      });
      expect(result).toEqual({ [modelId]: latest });
    } finally {
      Object.assign(env, { LANGFUSE_MIGRATION_V4_WRITE_MODE: mode });
    }
  });

  // The public API and the shared pricing-tier schema accept any string as a
  // usage key, so rows written through them must stay readable here.
  it("lists and reads models whose usage keys contain dots", async () => {
    const { projectId, caller } = await createCaller();
    const modelName = `dotted-keys-${randomUUID()}`;
    const prices = {
      input: 0.000001,
      "input.cached": 0.0000005,
      "output.reasoning-tokens": 0,
    };

    const { id: modelId } = await caller.models.upsert({
      modelId: null,
      projectId,
      modelName,
      matchPattern: `(?i)^(${modelName})$`,
      pricingTiers: [
        {
          name: "Standard",
          isDefault: true,
          priority: 0,
          conditions: [],
          prices,
        },
      ],
    });

    const list = await caller.models.getAll({
      projectId,
      searchString: modelName,
      page: 0,
      limit: 50,
    });

    expect(list.totalCount).toBe(1);
    expect(list.models).toHaveLength(1);
    expect(list.models[0].pricingTiers[0].prices).toEqual(prices);

    const model = await caller.models.getById({ projectId, modelId });
    expect(model.pricingTiers[0].prices).toEqual(prices);
  });
});

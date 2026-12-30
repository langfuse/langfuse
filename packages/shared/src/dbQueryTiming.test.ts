import { context } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { Prisma, PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { postgresConnectionRetryExtension } from "./dbConnectionRetry";
import {
  createPostgresQueryTimingExtension,
  type PostgresQueryTiming,
  withPostgresQueryName,
} from "./dbQueryTiming";
import { contextWithLangfuseProps } from "./server/headerPropagation";

describe("postgresQueryTimingExtension", () => {
  // Nothing listens on port 1, so every query fails fast without retries for
  // writes and raw queries; timings are recorded for failed queries too.
  const base = new PrismaClient({
    datasourceUrl: "postgresql://postgres:postgres@127.0.0.1:1/postgres",
  });
  const timings: PostgresQueryTiming[] = [];
  const client = base
    .$extends(postgresConnectionRetryExtension)
    .$extends(createPostgresQueryTimingExtension((t) => timings.push(t)));
  const contextManager = new AsyncLocalStorageContextManager();

  beforeAll(() => {
    contextManager.enable();
    context.setGlobalContextManager(contextManager);
  });

  afterAll(async () => {
    context.disable();
    await base.$disconnect();
  });

  it.each([
    [
      "orm.organization.create",
      () => client.organization.create({ data: { name: "x" } }),
    ],
    [
      "raw.select.dataset_items",
      () => client.$queryRaw`SELECT id FROM dataset_items WHERE id = ${"x"}`,
    ],
    [
      "raw.select.dataset_items",
      () =>
        client.$queryRaw(
          Prisma.sql`SELECT count(*) FROM "dataset_items" di WHERE di.id = ${"x"}`,
        ),
    ],
    [
      "raw.select.dataset_items",
      () =>
        client.$queryRawUnsafe(
          `-- latest items\nSELECT EXTRACT(epoch FROM created_at) FROM dataset_items`,
        ),
    ],
    [
      "raw.update.projects",
      () => client.$executeRawUnsafe(`UPDATE projects SET name = $1`, "x"),
    ],
    [
      "dataset_items.list_at_version",
      // A Prisma promise is lazy: the name only applies if the query starts
      // inside the naming context.
      () =>
        withPostgresQueryName(
          "dataset_items.list_at_version",
          () => client.$queryRaw`SELECT id FROM dataset_items`,
        ),
    ],
  ])("records %s with the request's route", async (query, run) => {
    timings.length = 0;
    const requestContext = contextWithLangfuseProps({
      clickhouse: { surface: "trpc", route: "datasets.itemsByDatasetId" },
    });

    await expect(
      context.with(requestContext, async () => await run()),
    ).rejects.toThrow("Can't reach database server");

    expect(timings).toEqual([
      {
        query,
        surface: "trpc",
        route: "datasets.itemsByDatasetId",
        durationMs: expect.any(Number),
      },
    ]);
  });
});

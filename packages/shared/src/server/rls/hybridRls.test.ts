// PROTOTYPE (hybrid RLS research spike): run with CLICKHOUSE_USER=langfuse after applying clickhouseRowPolicyStatements.

import { randomUUID } from "node:crypto";
import { createClient } from "@clickhouse/client";
import { beforeAll, describe, expect, it } from "vitest";

import { prisma } from "../../db";
import { instrumentAsync } from "../instrumentation";
import { getEnvironmentsForProject } from "../repositories/environments";
import { getTracesByIds, getTracesGroupedByName } from "../repositories/traces";
import { createEvent, createTrace } from "../test-utils/tracing-factory";
import { prismaRlsExtension, RlsRawSqlViolation } from "./prismaRls";
import {
  getRlsParams,
  parsePolicyConditions,
  withRlsParams,
  type RlsParams,
} from "./rlsParams";

const projectId = randomUUID();
const otherProjectId = randomUUID();
const rows = [
  { id: "t-prod-a", environment: "prod", teams: ["a"], name: "n1" },
  { id: "t-prod-b", environment: "prod", teams: ["b"], name: "n1" },
  { id: "t-dev-a", environment: "dev", teams: ["a"], name: "n2" },
  { id: "t-prod-ab", environment: "prod", teams: ["a", "b"], name: "n2" },
  { id: "t-prod-none", environment: "prod", teams: [], name: "n3" },
];
const ids = rows.map((r) => `${projectId}-${r.id}`);
const scopedPrisma = prisma.$extends(prismaRlsExtension);
// Writers must not be the RLS user: MVs read their source through the inserter's row policy.
const writer = createClient({
  url: process.env.CLICKHOUSE_URL,
  username: "default",
  password: "",
});

const scope = (...conditions: string[]): RlsParams =>
  getRlsParams({ projectId, grants: conditions.map(parsePolicyConditions) });

const visibleTraceIds = async (params: RlsParams) =>
  withRlsParams(params, async () =>
    (await getTracesByIds(ids, projectId))
      .map((t) => t.id.replace(`${projectId}-`, ""))
      .sort(),
  );

beforeAll(async () => {
  await writer.insert({
    table: "traces",
    format: "JSONEachRow",
    values: [
      ...rows.map((r) => ({
        ...createTrace({
          id: `${projectId}-${r.id}`,
          project_id: projectId,
          environment: r.environment,
          name: r.name,
        }),
        teams: r.teams,
      })),
      {
        ...createTrace({
          id: `${otherProjectId}-x`,
          project_id: otherProjectId,
          environment: "prod",
        }),
        teams: ["a"],
      },
    ],
  });
  await writer.insert({
    table: "events_full",
    format: "JSONEachRow",
    values: ["prod", "dev"].map((environment) =>
      createEvent({
        project_id: projectId,
        environment,
        trace_id: `${projectId}-e-${environment}`,
      } as any),
    ),
  });
  await prisma.organization.create({ data: { id: projectId, name: "rls" } });
  await prisma.project.create({
    data: { id: projectId, name: "rls", orgId: projectId },
  });
  await prisma.traceSession.createMany({
    data: [
      { id: "s-prod", projectId, environment: "prod" },
      { id: "s-dev", projectId, environment: "dev" },
    ],
  });
});

describe("ClickHouse row policies via LF_RLS_* settings on the shared executor", () => {
  it("scopes a legacy raw-SQL repository read by environment", async () => {
    expect(await visibleTraceIds(scope(`env:prod`))).toEqual([
      "t-prod-a",
      "t-prod-ab",
      "t-prod-b",
      "t-prod-none",
    ]);
  });

  it("scopes by teams with any-of semantics", async () => {
    expect(await visibleTraceIds(scope(`env:prod team:(b)`))).toEqual([
      "t-prod-ab",
      "t-prod-b",
    ]);
  });

  it("returns nothing for an empty grant set", async () => {
    expect(await visibleTraceIds(scope())).toEqual([]);
    expect(await visibleTraceIds(scope(`env:()`))).toEqual([]);
    expect(await visibleTraceIds(scope(`project:(${otherProjectId})`))).toEqual(
      [],
    );
  });

  it("scopes raw aggregates", async () => {
    const grouped = await withRlsParams(scope(`env:prod team:(a)`), () =>
      getTracesGroupedByName(projectId),
    );
    expect(grouped.map((g) => [g.name, Number(g.count)]).sort()).toEqual([
      ["n1", 1],
      ["n2", 1],
    ]);
  });

  it("scopes AST reads, including filter options", async () => {
    const envs = await withRlsParams(scope(`env:dev`), () =>
      getEnvironmentsForProject({ projectId }),
    );
    expect(envs.map((e) => e.environment).sort()).toEqual(["default", "dev"]);
  });

  it("fails closed when a query runs outside any RLS context", async () => {
    await expect(getTracesByIds(ids, projectId)).rejects.toThrow(
      /SQL_LF_RLS_scope/,
    );
  });

  it("keeps concurrent requests isolated", async () => {
    const cases = Array.from({ length: 60 }, (_, i) =>
      i % 3 === 0 ? "env:dev" : i % 3 === 1 ? "env:prod team:(b)" : "team:(a)",
    );
    const expected: Record<string, string[]> = {
      "env:dev": ["t-dev-a"],
      "env:prod team:(b)": ["t-prod-ab", "t-prod-b"],
      "team:(a)": ["t-dev-a", "t-prod-a", "t-prod-ab"],
    };
    const results = await Promise.all(
      cases.map((c) => visibleTraceIds(scope(c))),
    );
    results.forEach((result, i) => expect(result).toEqual(expected[cases[i]]));
  });

  it("keeps the scope across a new-trace root span", async () => {
    const traces = await withRlsParams(scope(`env:dev`), () =>
      instrumentAsync({ name: "job", startNewTrace: true }, () =>
        getTracesByIds(ids, projectId),
      ),
    );
    expect(traces.map((t) => t.id)).toEqual([`${projectId}-t-dev-a`]);
  });

  it("keeps the scope across timers and event-emitter callbacks", async () => {
    const traces = await withRlsParams(
      scope(`env:dev`),
      () =>
        new Promise<Awaited<ReturnType<typeof getTracesByIds>>>(
          (resolve, reject) =>
            setTimeout(
              () => getTracesByIds(ids, projectId).then(resolve, reject),
              5,
            ),
        ),
    );
    expect(traces.map((t) => t.id)).toEqual([`${projectId}-t-dev-a`]);
  });

  it("ORs grants that differ in both env and team without a cross product", async () => {
    expect(
      await visibleTraceIds(scope(`env:prod team:(a)`, `env:dev team:(b)`)),
    ).toEqual(["t-prod-a", "t-prod-ab"]);
    expect(
      await visibleTraceIds(scope(`env:prod team:(b)`, `env:dev`)),
    ).toEqual(["t-dev-a", "t-prod-ab", "t-prod-b"]);
  });

  it("admits the whole project for an unconditional grant", async () => {
    expect(
      await visibleTraceIds(scope(`env:dev`, `project:(${projectId})`)),
    ).toHaveLength(rows.length);
  });
});

describe("Prisma extension scoped to TraceSession", () => {
  it("filters top-level reads by environment", async () => {
    const sessions = await withRlsParams(scope(`env:prod`), () =>
      scopedPrisma.traceSession.findMany({ where: { projectId } }),
    );
    expect(sessions.map((s) => s.id)).toEqual(["s-prod"]);
  });

  it("filters by-id lookups", async () => {
    const session = await withRlsParams(scope(`env:prod`), () =>
      scopedPrisma.traceSession.findUnique({
        where: { id_projectId: { id: "s-dev", projectId } },
      }),
    );
    expect(session).toBeNull();
  });

  it("fails closed on raw SQL against a scoped table", async () => {
    const raw = withRlsParams(
      scope(`env:prod`),
      () =>
        scopedPrisma.$queryRaw`SELECT id FROM trace_sessions WHERE project_id = ${projectId}`,
    );
    await expect(raw).rejects.toThrow(RlsRawSqlViolation);
  });

  it("allows raw SQL against unscoped tables", async () => {
    const raw = await withRlsParams(
      scope(`env:prod`),
      () =>
        scopedPrisma.$queryRaw<
          { id: string }[]
        >`SELECT id FROM projects WHERE id = ${projectId}`,
    );
    expect(raw).toHaveLength(1);
  });

  it("leaks through a nested include", async () => {
    const project = await withRlsParams(scope(`env:prod`), () =>
      scopedPrisma.project.findUnique({
        where: { id: projectId },
        include: { sessions: true },
      }),
    );
    expect(project?.sessions.map((s) => s.id).sort()).toEqual([
      "s-dev",
      "s-prod",
    ]);
  });

  it("ORs grants in Postgres too", async () => {
    const sessions = await withRlsParams(
      scope(`env:prod team:(a)`, `env:dev`),
      () => scopedPrisma.traceSession.findMany({ where: { projectId } }),
    );
    expect(sessions.map((s) => s.id)).toEqual(["s-dev"]);
  });

  it("denies a team-restricted caller because the table has no teams column", async () => {
    const sessions = await withRlsParams(scope(`team:(a)`), () =>
      scopedPrisma.traceSession.findMany({ where: { projectId } }),
    );
    expect(sessions).toEqual([]);
  });
});

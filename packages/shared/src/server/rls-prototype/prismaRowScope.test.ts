// PROTOTYPE (RLS research spike): Prisma extension vs Postgres RLS, same calls, same data.

import { Prisma, PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { type RowScope } from "../query-ast/rowScope";
import { parsePolicyConditions, resolveRowScope } from "./policy";
import { RowScopeViolation, rowScopeExtension } from "./prismaRowScope";

const suffix = Date.now();
const org = `rls-org-${suffix}`;
const p1 = `rls-p1-${suffix}`;
const p2 = `rls-p2-${suffix}`;
const adminUrl =
  process.env.DATABASE_URL ??
  "postgresql://postgres:postgres@localhost:5432/postgres";
const admin = new PrismaClient({ datasourceUrl: adminUrl });
const rls = new PrismaClient({
  datasourceUrl: adminUrl.replace("postgres:postgres@", "rls_app:rls@"),
});

const scopeCheck = (env: string, team: string) => `
  project_id = current_setting('app.rls_project')
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(current_setting('app.rls_scope')::jsonb) d
    WHERE (jsonb_array_length(d->'env') = 0 OR ${env})
      AND (jsonb_array_length(d->'team') = 0 OR ${team}))`;
const hasTeam = `tags && ARRAY(SELECT 'team:' || t FROM jsonb_array_elements_text(d->'team') t)`;
const hasEnv = `environment IN (SELECT jsonb_array_elements_text(d->'env'))`;
const tablePolicies: Record<string, string> = {
  prompts: scopeCheck("false", hasTeam),
  trace_sessions: scopeCheck(hasEnv, "false"),
  datasets: scopeCheck("false", "false"),
  dataset_items: scopeCheck("false", "false"),
};

const scenarios: Record<
  string,
  { grants: string[]; prompts: string[]; sessions: string[]; items: number }
> = {
  "team a": {
    grants: [`project:(${p1}) team:(a)`],
    prompts: ["pa"],
    sessions: [],
    items: 0,
  },
  "env prod": {
    grants: [`project:(${p1}) env:prod`],
    prompts: [],
    sessions: ["s-prod"],
    items: 0,
  },
  "whole project": {
    grants: [`project:(${p1})`],
    prompts: ["pa", "pb", "pn"],
    sessions: ["s-dev", "s-prod"],
    items: 2,
  },
  "other project only (empty set)": {
    grants: [`project:(${p2})`],
    prompts: [],
    sessions: [],
    items: 0,
  },
};

type Db = Prisma.TransactionClient;

/** encodeScope encodes a row scope as the app.rls_scope setting the policies read. */
function encodeScope(scope: RowScope): string {
  if (scope.kind === "none") return "[]";
  if (scope.kind === "all") return `[{"env":[],"team":[]}]`;
  return JSON.stringify(
    scope.disjuncts.map((d) => ({
      env: d.environment ?? [],
      team: d.team ?? [],
    })),
  );
}

function viaApp<T>(scope: RowScope, fn: (db: Db) => Promise<T>): Promise<T> {
  return fn(admin.$extends(rowScopeExtension(p1, scope)) as unknown as Db);
}

function viaRls<T>(scope: RowScope, fn: (db: Db) => Promise<T>): Promise<T> {
  return rls.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.rls_project', ${p1}, true), set_config('app.rls_scope', ${encodeScope(scope)}, true)`;
    return fn(tx);
  });
}

const prompt = (name: string, tags: string[], projectId = p1) => ({
  name,
  tags,
  projectId,
  version: 1,
  createdBy: "test",
  prompt: "hi",
});

const reads = {
  "prompt.findMany": (db: Db) =>
    db.prompt
      .findMany({
        where: { projectId: p1 },
        select: { name: true },
        orderBy: { name: "asc" },
      })
      .then((r) => r.map((x) => x.name)),
  "prompt.count": (db: Db) => db.prompt.count({ where: { projectId: p1 } }),
  "prompt.groupBy": (db: Db) =>
    db.prompt
      .groupBy({
        by: ["version"],
        where: { projectId: p1 },
        _count: { _all: true },
      })
      .then((r) => r.map((x) => x._count._all)),
  "prompt.findUnique hidden id": (db: Db) =>
    db.prompt
      .findUnique({
        where: {
          projectId_name_version: { projectId: p1, name: "pb", version: 1 },
        },
      })
      .then((r) => r?.name ?? null),
  "project include Prompt (nested list)": (db: Db) =>
    db.project
      .findUnique({
        where: { id: p1 },
        include: { Prompt: { orderBy: { name: "asc" } } },
      })
      .then((r) => r?.Prompt.map((x) => x.name)),
  "project _count Prompt": (db: Db) =>
    db.project
      .findUnique({
        where: { id: p1 },
        select: { _count: { select: { Prompt: true } } },
      })
      .then((r) => r?._count.Prompt),
  "project where Prompt some pb (existence probe)": (db: Db) =>
    db.project.count({ where: { id: p1, Prompt: { some: { name: "pb" } } } }),
  "project where Prompt every team:a": (db: Db) =>
    db.project.count({
      where: { id: p1, Prompt: { every: { tags: { has: "team:a" } } } },
    }),
  "dataset include items": (db: Db) =>
    db.dataset
      .findMany({ where: { projectId: p1 }, include: { datasetItems: true } })
      .then((r) => r.flatMap((d) => d.datasetItems).length),
  "traceSession.findMany": (db: Db) =>
    db.traceSession
      .findMany({ where: { projectId: p1 }, orderBy: { id: "asc" } })
      .then((r) => r.map((x) => x.id)),
};

beforeAll(async () => {
  await admin.$executeRawUnsafe(
    `DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'rls_app') THEN CREATE ROLE rls_app LOGIN PASSWORD 'rls'; END IF; END $$`,
  );
  await admin.$executeRawUnsafe(
    `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO rls_app`,
  );
  for (const [table, check] of Object.entries(tablePolicies)) {
    await admin.$executeRawUnsafe(
      `ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`,
    );
    await admin.$executeRawUnsafe(
      `DROP POLICY IF EXISTS rls_scope ON ${table}`,
    );
    await admin.$executeRawUnsafe(
      `CREATE POLICY rls_scope ON ${table} TO rls_app USING (${check})`,
    );
  }
  await admin.organization.create({ data: { id: org, name: org } });
  await admin.project.createMany({
    data: [
      { id: p1, orgId: org, name: p1 },
      { id: p2, orgId: org, name: p2 },
    ],
  });
  await admin.prompt.createMany({
    data: [
      prompt("pa", ["team:a"]),
      prompt("pb", ["team:b"]),
      prompt("pn", []),
      prompt("px", ["team:a"], p2),
    ],
  });
  await admin.traceSession.createMany({
    data: [
      { id: "s-prod", projectId: p1, environment: "prod" },
      { id: "s-dev", projectId: p1, environment: "dev" },
    ],
  });
  await admin.dataset.create({
    data: { id: `d-${suffix}`, projectId: p1, name: "d1" },
  });
  await admin.datasetItem.createMany({
    data: [
      { projectId: p1, datasetId: `d-${suffix}` },
      { projectId: p1, datasetId: `d-${suffix}` },
    ],
  });
});

afterAll(async () => {
  await admin.organization.delete({ where: { id: org } });
  for (const table of Object.keys(tablePolicies)) {
    await admin.$executeRawUnsafe(
      `ALTER TABLE ${table} DISABLE ROW LEVEL SECURITY`,
    );
    await admin.$executeRawUnsafe(
      `DROP POLICY IF EXISTS rls_scope ON ${table}`,
    );
  }
  await admin.$disconnect();
  await rls.$disconnect();
});

describe.each(Object.entries(scenarios))("%s", (_name, scenario) => {
  const scope = resolveRowScope(scenario.grants.map(parsePolicyConditions), p1);

  it("returns exactly the granted rows on both routes", async () => {
    for (const via of [viaApp, viaRls]) {
      expect(await via(scope, reads["prompt.findMany"])).toEqual(
        scenario.prompts,
      );
      expect(await via(scope, reads["traceSession.findMany"])).toEqual(
        scenario.sessions,
      );
      expect(await via(scope, reads["dataset include items"])).toEqual(
        scenario.items,
      );
    }
  });

  it.each(Object.keys(reads))("%s matches Postgres RLS", async (key) => {
    const read = reads[key as keyof typeof reads] as (
      db: Db,
    ) => Promise<unknown>;
    expect(await viaApp(scope, read)).toEqual(await viaRls(scope, read));
  });
});

describe("writes under a team:a grant", () => {
  const scope = resolveRowScope(
    [parsePolicyConditions(`project:(${p1}) team:(a)`)],
    p1,
  );
  const commit = (db: Db) =>
    db.prompt
      .updateMany({ where: { projectId: p1 }, data: { commitMessage: "x" } })
      .then((r) => r.count);

  it("updateMany touches only visible rows on both routes", async () => {
    expect(await viaApp(scope, commit)).toBe(1);
    expect(await viaRls(scope, commit)).toBe(1);
  });

  it("create outside the scope is refused on both routes", async () => {
    const create = (db: Db) =>
      db.prompt.create({ data: prompt("new-b", ["team:b"]) });
    await expect(viaApp(scope, create)).rejects.toThrow(RowScopeViolation);
    await expect(viaRls(scope, create)).rejects.toThrow(/row-level security/);
  });

  it("nested create through a relation bypasses the extension but not RLS", async () => {
    const nested = (name: string) => (db: Db) =>
      db.project.update({
        where: { id: p1 },
        data: {
          Prompt: {
            create: {
              name,
              tags: ["team:b"],
              version: 1,
              createdBy: "t",
              prompt: "x",
            },
          },
        },
      });
    await expect(viaApp(scope, nested("nested-app"))).resolves.toBeTruthy();
    await expect(viaRls(scope, nested("nested-rls"))).rejects.toThrow(
      /row-level security/,
    );
  });

  it("a unique-constraint error reveals a hidden row on both routes", async () => {
    const clash = (db: Db) =>
      db.prompt.create({ data: prompt("pb", ["team:a"]) });
    await expect(viaApp(scope, clash)).rejects.toThrow(/Unique constraint/);
    await expect(viaRls(scope, clash)).rejects.toThrow(/Unique constraint/);
  });
});

describe("raw SQL and connection state", () => {
  const scope = resolveRowScope(
    [parsePolicyConditions(`project:(${p1}) team:(a)`)],
    p1,
  );
  const raw = (db: Db) =>
    db.$queryRaw<
      { name: string }[]
    >`SELECT name FROM prompts WHERE project_id = ${p1} AND name IN ('pa','pb','pn') ORDER BY name`.then(
      (r) => r.map((x) => x.name),
    );

  it("$queryRaw bypasses the extension but not RLS", async () => {
    expect(await viaApp(scope, raw)).toEqual(["pa", "pb", "pn"]);
    expect(await viaRls(scope, raw)).toEqual(["pa"]);
  });

  it("a pooled connection outside the scoped transaction sees nothing or errors", async () => {
    await viaRls(scope, raw);
    const outside = rls.prompt.findMany({ where: { projectId: p1 } });
    await expect(
      outside.then((r) => r.length).catch(() => "error"),
    ).resolves.toSatisfy((v) => v === 0 || v === "error");
  });
});

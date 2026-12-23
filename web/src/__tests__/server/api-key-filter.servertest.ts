import { v4 as uuidv4 } from "uuid";

import { type FilterState, InvalidRequestError } from "@langfuse/shared";
import { Prisma, prisma } from "@langfuse/shared/src/db";
import {
  createApiKey,
  createOrgProjectAndApiKey,
} from "@langfuse/shared/src/server";
import {
  OrganizationId,
  ProjectId,
  SystemRoleId,
  UserId,
} from "@langfuse/shared/rbac";

import { apiKeyFilterToSql } from "@/src/features/apiKeys/server/apiKeyFilterToSql";

describe("apiKeyFilterToSql", () => {
  let keys: Awaited<ReturnType<typeof createKeys>>;

  beforeAll(async () => {
    keys = await createKeys();
  });

  it("matches the key name", async () => {
    const found = await findKeys(keys, [
      { column: "name", type: "string", operator: "contains", value: "ALPHA" },
    ]);

    expect(found).toEqual([keys.orgAdmin]);
  });

  it("matches a permission by role display name or by individual action", async () => {
    const byName = await findKeys(keys, [
      permission("any of", ["Full access", "viewer"]),
    ]);
    const notByName = await findKeys(keys, [
      permission("none of", ["Full access", "Viewer"]),
    ]);
    const keyAdmins = await findKeys(keys, [
      permission("any of", ["apiKeys:CUD"]),
    ]);
    const nonScorers = await findKeys(keys, [
      permission("none of", ["scores:save"]),
    ]);
    const mixed = await findKeys(keys, [
      permission("any of", ["Viewer", "apiKeys:CUD"]),
    ]);
    const byRoleId = await findKeys(keys, [permission("any of", ["ADMIN"])]);

    expect(byName).toEqual(sorted([keys.orgAdmin, keys.userViewer]));
    expect(notByName).toEqual(sorted([keys.projectScores, keys.projectApp]));
    expect(keyAdmins).toEqual([keys.orgAdmin]);
    expect(nonScorers).toEqual([keys.userViewer]);
    expect(mixed).toEqual(sorted([keys.orgAdmin, keys.userViewer]));
    expect(byRoleId).toEqual([]);
  });

  it("matches the creator's or the bound user's name", async () => {
    const jane = await findKeys(keys, [
      { column: "user", type: "string", operator: "contains", value: "jane" },
    ]);
    const notBob = await findKeys(keys, [
      {
        column: "user",
        type: "string",
        operator: "does not contain",
        value: "bob",
      },
    ]);

    expect(jane).toEqual(sorted([keys.userViewer, keys.projectApp]));
    expect(notBob).toEqual(
      sorted([keys.orgAdmin, keys.projectApp, keys.userViewer]),
    );
  });

  it("searches the text across names, users and permissions", async () => {
    expect(await searchKeys(keys, "GAMMA")).toEqual([keys.projectApp]);
    expect(await searchKeys(keys, "jane")).toEqual(
      sorted([keys.userViewer, keys.projectApp]),
    );
    expect(await searchKeys(keys, "scores ingestion")).toEqual([
      keys.projectScores,
    ]);
    expect(await searchKeys(keys, "apiKeys:CUD")).toEqual([keys.orgAdmin]);
    expect(await searchKeys(keys, "100%")).toEqual([]);
  });

  it("rejects an unknown column and a filter type the column does not take", () => {
    expect(() =>
      apiKeyFilterToSql({
        filter: [
          { column: "secret", type: "string", operator: "=", value: "x" },
        ],
      }),
    ).toThrow(InvalidRequestError);
    expect(() =>
      apiKeyFilterToSql({
        filter: [{ column: "name", type: "number", operator: "=", value: 1 }],
      }),
    ).toThrow(InvalidRequestError);
  });
});

/** createKeys creates one key per scope with distinct names, roles and users */
async function createKeys() {
  const { orgId, projectId } = await createOrgProjectAndApiKey();
  const [jane, bob] = await Promise.all([
    createUser("Jane Doe"),
    createUser("Bob Roe"),
  ]);
  const tenant = OrganizationId(orgId);
  const create = async (
    opts: Omit<Parameters<typeof createApiKey>[1], "tenant">,
  ) => (await createApiKey(prisma, { tenant, ...opts })).id;
  return {
    orgAdmin: await create({
      scope: OrganizationId(orgId),
      role: SystemRoleId("ADMIN"),
      createdBy: "system",
      name: "alpha key",
    }),
    projectScores: await create({
      scope: ProjectId(projectId),
      role: SystemRoleId("SCORES_INGEST"),
      createdBy: UserId(bob.id),
      name: "beta key",
    }),
    projectApp: await create({
      scope: ProjectId(projectId),
      role: SystemRoleId("APPLICATION"),
      createdBy: UserId(jane.id),
      name: "gamma key",
    }),
    userViewer: await create({
      scope: UserId(jane.id),
      role: SystemRoleId("VIEWER"),
      createdBy: UserId(jane.id),
    }),
  };
}

/** findKeys lists, sorted, the ids of the given keys that match the filter */
async function findKeys(
  keys: Record<string, string>,
  filter: FilterState,
): Promise<string[]> {
  return queryKeys(keys, apiKeyFilterToSql({ filter }));
}

/** searchKeys lists, sorted, the ids of the given keys that match the search text */
async function searchKeys(
  keys: Record<string, string>,
  searchQuery: string,
): Promise<string[]> {
  return queryKeys(keys, apiKeyFilterToSql({ searchQuery }));
}

async function queryKeys(
  keys: Record<string, string>,
  condition: Prisma.Sql,
): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT ak.id FROM api_keys ak
    WHERE ak.id IN (${Prisma.join(Object.values(keys))})
    AND ${condition}
    ORDER BY ak.id`;
  return rows.map((row) => row.id);
}

function permission(
  operator: "any of" | "none of",
  value: string[],
): FilterState[number] {
  return { column: "permission", type: "stringOptions", operator, value };
}

async function createUser(name: string) {
  return prisma.user.create({
    data: { id: uuidv4(), name, email: `api-key-filter-${uuidv4()}@test.com` },
  });
}

function sorted(ids: string[]) {
  return [...ids].sort();
}

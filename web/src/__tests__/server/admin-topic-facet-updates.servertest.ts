import type { NextApiRequest, NextApiResponse } from "next";
import { createMocks } from "node-mocks-http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@langfuse/shared/src/db";
import { createOrgProjectAndApiKey } from "@langfuse/shared/src/server";
import {
  ensureDefaultTopicFacets,
  listTopicFacets,
  readTopicFacetBackfill,
  saveTopicRule,
} from "@langfuse/shared/topics/server";
import { env } from "@/src/env.mjs";
import handler from "@/src/pages/api/admin/topic-facet-updates";

const ADMIN_API_KEY = "test-admin-api-key";

async function post(body: Record<string, unknown>, token = ADMIN_API_KEY) {
  const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body,
  });
  await handler(req, res);
  return { status: res._getStatusCode(), body: res._getJSONData() };
}

describe("POST /api/admin/topic-facet-updates", () => {
  const original = {
    key: env.ADMIN_API_KEY,
    region: env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION,
  };
  const setEnv = (key: string | undefined, region: string | undefined) =>
    Object.assign(env, {
      ADMIN_API_KEY: key,
      NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: region,
    });
  beforeAll(() => setEnv(ADMIN_API_KEY, "EU"));
  afterAll(() => setEnv(original.key, original.region));

  it("updates lagging built-in facets once, without a backfill", async () => {
    const { projectId } = await createOrgProjectAndApiKey();
    const sentiment = (await ensureDefaultTopicFacets(projectId)).find(
      (facet) => facet.name === "Sentiment",
    )!;
    await prisma.evaluatorVersion.updateMany({
      where: { evaluatorId: sentiment.id },
      data: { version: 1 },
    });
    // A live map on the facet is what a backfill would re-summarize.
    await saveTopicRule({
      projectId,
      name: "Live map",
      enabled: true,
      sampling: 1,
      filter: [],
      facetIds: [sentiment.id],
    });
    const version = async () =>
      (await listTopicFacets(projectId)).find(
        (facet) => facet.id === sentiment.id,
      )?.versions[0]?.version;

    expect((await post({ projectId }, "wrong-key")).status).toBe(401);
    expect(await post({ projectId })).toEqual({
      status: 200,
      body: {
        dryRun: true,
        pendingProjects: 1,
        pendingFacets: { Sentiment: 1 },
        updatedProjectIds: [],
        failedProjectIds: [],
      },
    });
    expect(await version()).toBe(1);

    expect((await post({ projectId, facetName: "unknown" })).status).toBe(400);
    expect(
      (await post({ projectId, dryRun: false, skipProjectIds: [projectId] }))
        .body,
    ).toMatchObject({ pendingProjects: 0, updatedProjectIds: [] });
    expect(
      (await post({ projectId, dryRun: false, facetName: "Outcome" })).body,
    ).toMatchObject({ pendingProjects: 0, updatedProjectIds: [] });
    expect(await version()).toBe(1);

    expect(
      (await post({ projectId, dryRun: false, facetName: "sentiment" })).body,
    ).toMatchObject({
      updatedProjectIds: [projectId],
      failedProjectIds: [],
    });
    expect(await version()).toBe(sentiment.versions[0]!.version);
    expect(await readTopicFacetBackfill(projectId)).toBeNull();

    expect((await post({ projectId, dryRun: false })).body).toMatchObject({
      pendingProjects: 0,
      updatedProjectIds: [],
    });
  });
});

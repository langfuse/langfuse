import { randomUUID } from "node:crypto";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { env } from "@/src/env.mjs";
import { TELEMETRY_CRON_JOB_NAME } from "@/src/features/telemetry";
import { appRouter } from "@/src/server/api/root";
import { createInnerTRPCContext } from "@/src/server/api/trpc";
import { prisma } from "@langfuse/shared/src/db";
import { env as sharedEnv } from "@langfuse/shared/src/env";

const originalEnv = {
  NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION,
  TELEMETRY_ENABLED: env.TELEMETRY_ENABLED,
  LANGFUSE_EE_LICENSE_KEY: env.LANGFUSE_EE_LICENSE_KEY,
};
// The self-hosted plan, which decides whether TELEMETRY_ENABLED=false is
// honored, is read from the shared package's env.
const originalSharedLicenseKey = sharedEnv.LANGFUSE_EE_LICENSE_KEY;
let originalJob: Awaited<ReturnType<typeof prisma.cronJobs.findUnique>>;

const ORG_ID = "telemetry-instance-id-org";

const caller = () =>
  appRouter.createCaller({
    ...createInnerTRPCContext({
      session: createSession({
        organizations: [{ id: ORG_ID, role: "OWNER" }],
      }),
      headers: {},
    }),
    prisma,
  });

beforeAll(async () => {
  originalJob = await prisma.cronJobs.findUnique({
    where: { name: TELEMETRY_CRON_JOB_NAME },
  });
});

afterEach(async () => {
  Object.assign(env, originalEnv);
  sharedEnv.LANGFUSE_EE_LICENSE_KEY = originalSharedLicenseKey;
  await prisma.cronJobs.deleteMany({
    where: { name: TELEMETRY_CRON_JOB_NAME },
  });
  if (originalJob) await prisma.cronJobs.create({ data: originalJob });
});

describe("telemetry.instanceId", () => {
  it("reports the id the telemetry job stored, or why there is none", async () => {
    Object.assign(env, {
      NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: undefined,
      TELEMETRY_ENABLED: "true",
      LANGFUSE_EE_LICENSE_KEY: undefined,
    });
    sharedEnv.LANGFUSE_EE_LICENSE_KEY = undefined;
    await prisma.cronJobs.deleteMany({
      where: { name: TELEMETRY_CRON_JOB_NAME },
    });
    await expect(
      caller().telemetry.instanceId({ orgId: ORG_ID }),
    ).resolves.toEqual({
      status: "not-assigned",
    });

    const instanceId = randomUUID();
    await prisma.cronJobs.create({
      data: { name: TELEMETRY_CRON_JOB_NAME, state: instanceId },
    });
    await expect(
      caller().telemetry.instanceId({ orgId: ORG_ID }),
    ).resolves.toEqual({
      status: "available",
      instanceId,
    });

    Object.assign(env, { TELEMETRY_ENABLED: "false" });
    await expect(
      caller().telemetry.instanceId({ orgId: ORG_ID }),
    ).resolves.toEqual({
      status: "telemetry-disabled",
    });
  });

  it("rejects users who are not members of the organization", async () => {
    Object.assign(env, { NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: undefined });
    await expect(
      caller().telemetry.instanceId({ orgId: "another-org" }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
});

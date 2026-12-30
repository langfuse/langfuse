import { testFeatureFlags } from "@/src/__tests__/fixtures/feature-flags";
import type { Session } from "next-auth";
import type { JWT } from "next-auth/jwt";
import { randomUUID } from "crypto";

import type { Plan } from "@langfuse/shared";
import { prisma, Role } from "@langfuse/shared/src/db";
import { createOrgMembership } from "@langfuse/shared/memberships";
import { createApiKey } from "@langfuse/shared/src/server";
import { OrganizationId, SystemRoleId, UserId } from "@langfuse/shared/rbac";
import { env } from "@/src/env.mjs";
import { userAccountRouter } from "@/src/server/api/routers/userAccount";
import {
  createInnerTRPCContext,
  createTRPCRouter,
} from "@/src/server/api/trpc";
import { getFeaturePreviewOptOutFlag } from "@/src/features/feature-flags/utils";
import { INTERNAL_FEATURE_FLAG } from "@/src/features/feature-flags/available-flags";
import { getSessionLoginAt } from "@/src/features/auth/lib/sessionExpiration";
import { getAuthOptions } from "@/src/server/auth";
import { createSession } from "@/src/__tests__/fixtures/session-factory";

const testRouter = createTRPCRouter({ userAccount: userAccountRouter });

describe("userAccountRouter.setFeaturePreviewEnabled", () => {
  const originalCloudRegion = env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION;

  beforeEach(() => {
    (env as any).NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = "DEV";
  });

  afterEach(() => {
    (env as any).NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = originalCloudRegion;
  });

  it("enables a preview, leaving other flags intact", async () => {
    const { caller, userId } = await createCaller({
      featureFlags: ["templateFlag"],
    });

    const result = await caller.userAccount.setFeaturePreviewEnabled({
      flag: "sessionViewV2",
      enabled: true,
    });

    expect(result).toEqual({
      success: true,
      flag: "sessionViewV2",
      enabled: true,
    });

    const user = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { featureFlags: true },
    });
    expect(user.featureFlags).toEqual(["templateFlag", "sessionViewV2"]);
  });

  it("allows users to enable the session timeline preview", async () => {
    const { caller, userId } = await createCaller();

    await caller.userAccount.setFeaturePreviewEnabled({
      flag: "sessionViewV2Timeline",
      enabled: true,
    });

    const user = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { featureFlags: true },
    });
    expect(user.featureFlags).toEqual([
      "templateFlag",
      "sessionViewV2Timeline",
      "sessionViewV2",
    ]);
  });

  it("persists a global opt-out when disabling a preview", async () => {
    const { caller, userId } = await createCaller({
      featureFlags: ["templateFlag", "sessionViewV2"],
    });

    const result = await caller.userAccount.setFeaturePreviewEnabled({
      flag: "sessionViewV2",
      enabled: false,
    });

    expect(result).toEqual({
      success: true,
      flag: "sessionViewV2",
      enabled: false,
    });

    const user = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { featureFlags: true },
    });
    expect(user.featureFlags).toEqual([
      "templateFlag",
      getFeaturePreviewOptOutFlag("sessionViewV2"),
      getFeaturePreviewOptOutFlag("sessionViewV2Timeline"),
    ]);
  });

  it("rejects enabling in self-hosted deployments", async () => {
    const { caller } = await createCaller();
    (env as any).NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = undefined;

    await expect(
      caller.userAccount.setFeaturePreviewEnabled({
        flag: "sessionViewV2",
        enabled: true,
      }),
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });

  it("lets only members of a session evals project turn on the session evals preview without Internal view", async () => {
    const member = await createCaller({ sessionEvalsEnabled: true });
    await member.caller.userAccount.setFeaturePreviewEnabled({
      flag: "sessionTranscriptEvals",
      enabled: true,
    });
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: member.userId },
      select: { featureFlags: true },
    });
    expect(user.featureFlags).toEqual([
      "templateFlag",
      "sessionTranscriptEvals",
    ]);

    const { caller } = await createCaller();
    await expect(
      caller.userAccount.setFeaturePreviewEnabled({
        flag: "sessionTranscriptEvals",
        enabled: true,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("userAccountRouter.setViewMode", () => {
  const originalEnv = {
    LANGFUSE_ENABLE_EXPERIMENTAL_FEATURES:
      env.LANGFUSE_ENABLE_EXPERIMENTAL_FEATURES,
    NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION,
  };
  beforeEach(() => {
    Object.assign(env, {
      LANGFUSE_ENABLE_EXPERIMENTAL_FEATURES: "false",
      NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: undefined,
    });
  });
  afterEach(() => {
    Object.assign(env, originalEnv);
  });

  it("lets staff switch views without V4 while preserving other preferences", async () => {
    const { caller, userId } = await createCaller({
      emailDomain: "clickhouse.com",
      featureFlags: ["sessionViewV2"],
    });
    await caller.userAccount.setViewMode({ mode: "EXTERNAL" });
    await caller.userAccount.setViewMode({ mode: "EXTERNAL" });
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: userId } }))
        .featureFlags,
    ).toEqual([
      "sessionViewV2",
      getFeaturePreviewOptOutFlag(INTERNAL_FEATURE_FLAG),
    ]);
    await caller.userAccount.setViewMode({ mode: "INTERNAL" });
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
    });
    expect(user.featureFlags).toEqual(["sessionViewV2"]);
  });

  it("lets external users opt out but not enable internal view", async () => {
    const { caller, userId } = await createCaller();
    await expect(
      caller.userAccount.setViewMode({ mode: "INTERNAL" }),
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await caller.userAccount.setViewMode({ mode: "EXTERNAL" });
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
    });
    expect(user.featureFlags).toContain(
      getFeaturePreviewOptOutFlag(INTERNAL_FEATURE_FLAG),
    );
  });
});

describe("userAccountRouter.signOutAllSessions", () => {
  it("advances the user's session revocation timestamp", async () => {
    const { caller, userId } = await createCaller();
    const beforeRevocation = new Date();

    await expect(caller.userAccount.signOutAllSessions()).resolves.toEqual({
      success: true,
    });

    const user = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { sessionsExpiredAt: true },
    });
    expect(user.sessionsExpiredAt?.getTime()).toBeGreaterThanOrEqual(
      beforeRevocation.getTime(),
    );
  });

  it("evicts an older session and admits a later one", async () => {
    const { caller, userId, email, session } = await createCaller();
    const revokedLoginAt = (await getSessionLoginAt(email, prisma)).getTime();

    await caller.userAccount.signOutAllSessions();

    const sessionCallback = await getSessionCallback();

    const revoked = await sessionCallback({
      session,
      token: { email, sub: userId, loginAt: revokedLoginAt },
    });
    expect(revoked.user).toBeNull();

    const reLoginAt = (await getSessionLoginAt(email, prisma)).getTime();
    const admitted = await sessionCallback({
      session,
      token: { email, sub: userId, loginAt: reLoginAt },
    });
    expect(admitted.user).not.toBeNull();
  });
});

describe("userAccountRouter.delete", () => {
  it("audits the revocation of the user's bound gateway keys in each organization", async () => {
    const { caller, userId, orgId } = await createCaller();
    const otherOrg = await prisma.organization.create({
      data: { name: `User Account Test Org ${randomUUID()}` },
    });
    const keys = await Promise.all(
      [orgId, otherOrg.id].map((owner) =>
        createApiKey(prisma, {
          tenant: OrganizationId(owner),
          scope: UserId(userId),
          role: SystemRoleId("AI_GATEWAY"),
          createdBy: UserId(userId),
        }),
      ),
    );

    await caller.userAccount.delete();

    const entries = await prisma.auditLog.findMany({
      where: { resourceId: { in: keys.map((key) => key.id) } },
      select: { resourceId: true, orgId: true, action: true, userId: true },
    });
    expect(entries).toHaveLength(2);
    expect(entries).toEqual(
      expect.arrayContaining([
        { resourceId: keys[0].id, orgId, action: "delete", userId },
        {
          resourceId: keys[1].id,
          orgId: otherOrg.id,
          action: "delete",
          userId,
        },
      ]),
    );
    expect(
      await prisma.apiKey.count({
        where: { id: { in: keys.map((key) => key.id) } },
      }),
    ).toBe(0);
  });

  it("does not let a deleted account's session resolve to a new account with the same email", async () => {
    const { caller, userId, email, session } = await createCaller();
    const deletedLoginAt = (await getSessionLoginAt(email, prisma)).getTime();

    await caller.userAccount.delete();
    const replacement = await prisma.user.create({
      data: { id: `user-${randomUUID()}`, email },
    });

    const sessionCallback = await getSessionCallback();
    const stale = await sessionCallback({
      session,
      token: { email, sub: userId, loginAt: deletedLoginAt },
    });
    expect(stale.user).toBeNull();

    const replacementLoginAt = (
      await getSessionLoginAt(email, prisma)
    ).getTime();
    const fresh = await sessionCallback({
      session,
      token: { email, sub: replacement.id, loginAt: replacementLoginAt },
    });
    expect(fresh.user?.id).toBe(replacement.id);
  });
});

describe("userAccountRouter.setV4BetaEnabled and session v4 gating", () => {
  const originalProcessCloudRegion =
    process.env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION;
  const originalEnv = {
    NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION,
    LANGFUSE_MIGRATION_V4_WRITE_MODE: env.LANGFUSE_MIGRATION_V4_WRITE_MODE,
    LANGFUSE_MIGRATION_V4_ALLOW_PREVIEW_OPT_IN:
      env.LANGFUSE_MIGRATION_V4_ALLOW_PREVIEW_OPT_IN,
    LANGFUSE_V4_CUTOFF_EXEMPT_PROJECT_IDS:
      env.LANGFUSE_V4_CUTOFF_EXEMPT_PROJECT_IDS,
  };

  afterEach(() => {
    Object.assign(env, originalEnv);
    if (originalProcessCloudRegion === undefined) {
      delete process.env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION;
    } else {
      process.env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION =
        originalProcessCloudRegion;
    }
  });

  it("gates Cloud toggle and migration UI on LANGFUSE_V4_CUTOFF_EXEMPT_PROJECT_IDS and allows one-way recovery", async () => {
    const { caller, userId, orgId, projectId, email, session } =
      await createCaller();
    await createOrgMembership(prisma, {
      orgId,
      userId,
      role: Role.OWNER,
    });

    process.env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = "US";
    Object.assign(env, {
      NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: "US",
      LANGFUSE_MIGRATION_V4_WRITE_MODE: "dual",
      LANGFUSE_MIGRATION_V4_ALLOW_PREVIEW_OPT_IN: "true",
      LANGFUSE_V4_CUTOFF_EXEMPT_PROJECT_IDS: [],
    });

    const sessionCallback = await getSessionCallback();
    const loginAt = (await getSessionLoginAt(email, prisma)).getTime();

    // Non-exempt Cloud user: migration UI and toggle are off, and DB v4BetaEnabled is not overridden.
    const nonExemptSession = await sessionCallback({
      session,
      token: { email, sub: userId, loginAt },
    });
    expect(nonExemptSession.user?.v4UpgradeUiAvailable).toBe(false);
    expect(nonExemptSession.user?.canToggleV4).toBe(false);
    expect(nonExemptSession.user?.v4BetaEnabled).toBe(false);

    // One-way recovery (false -> true) succeeds, then opting back out (true -> false) is blocked.
    await expect(
      caller.userAccount.setV4BetaEnabled({ enabled: true }),
    ).resolves.toEqual({
      success: true,
      v4BetaEnabled: true,
      canToggleV4: false,
    });
    await expect(
      caller.userAccount.setV4BetaEnabled({ enabled: false }),
    ).resolves.toEqual({
      success: true,
      v4BetaEnabled: true,
      canToggleV4: false,
    });
    expect(
      (
        await prisma.user.findUniqueOrThrow({
          where: { id: userId },
          select: { v4BetaEnabled: true },
        })
      ).v4BetaEnabled,
    ).toBe(true);

    // Exempt Cloud user: migration UI and toggle are enabled, and opting out persists.
    Object.assign(env, {
      LANGFUSE_V4_CUTOFF_EXEMPT_PROJECT_IDS: [projectId],
    });
    const exemptSession = await sessionCallback({
      session,
      token: { email, sub: userId, loginAt },
    });
    expect(exemptSession.user?.v4UpgradeUiAvailable).toBe(true);
    expect(exemptSession.user?.canToggleV4).toBe(true);

    await expect(
      caller.userAccount.setV4BetaEnabled({ enabled: false }),
    ).resolves.toEqual({
      success: true,
      v4BetaEnabled: false,
      canToggleV4: true,
    });
    expect(
      (
        await prisma.user.findUniqueOrThrow({
          where: { id: userId },
          select: { v4BetaEnabled: true },
        })
      ).v4BetaEnabled,
    ).toBe(false);
  });

  it("preserves self-hosted dual toggling and locks self-hosted events_only to v4", async () => {
    const { caller, userId, orgId, email, session } = await createCaller();
    await createOrgMembership(prisma, {
      orgId,
      userId,
      role: Role.OWNER,
    });

    const sessionCallback = await getSessionCallback();
    const loginAt = (await getSessionLoginAt(email, prisma)).getTime();

    delete process.env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION;
    Object.assign(env, {
      NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: undefined,
      LANGFUSE_MIGRATION_V4_WRITE_MODE: "dual",
      LANGFUSE_MIGRATION_V4_ALLOW_PREVIEW_OPT_IN: "true",
      LANGFUSE_V4_CUTOFF_EXEMPT_PROJECT_IDS: [],
    });

    const dualSession = await sessionCallback({
      session,
      token: { email, sub: userId, loginAt },
    });
    expect(dualSession.user?.v4UpgradeUiAvailable).toBe(true);
    expect(dualSession.user?.canToggleV4).toBe(true);
    await expect(
      caller.userAccount.setV4BetaEnabled({ enabled: true }),
    ).resolves.toEqual({
      success: true,
      v4BetaEnabled: true,
      canToggleV4: true,
    });

    Object.assign(env, {
      LANGFUSE_MIGRATION_V4_WRITE_MODE: "events_only",
    });

    const eventsOnlySession = await sessionCallback({
      session,
      token: { email, sub: userId, loginAt },
    });
    expect(eventsOnlySession.user?.v4UpgradeUiAvailable).toBe(false);
    expect(eventsOnlySession.user?.canToggleV4).toBe(false);
    expect(eventsOnlySession.user?.v4BetaEnabled).toBe(true);
    await expect(
      caller.userAccount.setV4BetaEnabled({ enabled: false }),
    ).resolves.toEqual({
      success: true,
      v4BetaEnabled: true,
      canToggleV4: false,
    });
  });
});

async function getSessionCallback() {
  return (await getAuthOptions()).callbacks?.session as (params: {
    session: Session;
    token: JWT;
  }) => Promise<Session>;
}

async function createCaller({
  plan = "cloud:hobby",
  aiFeaturesEnabled = true,
  featureFlags = ["templateFlag"],
  includeProjectInSession = true,
  sessionEvalsEnabled = false,
  emailDomain = "example.com",
}: {
  plan?: Plan;
  aiFeaturesEnabled?: boolean;
  featureFlags?: string[];
  includeProjectInSession?: boolean;
  sessionEvalsEnabled?: boolean;
  // Domain only — the local part is always unique so reruns against the same
  // database do not trip the users.email unique constraint.
  emailDomain?: string;
} = {}) {
  const id = randomUUID();
  const orgId = `org-${id}`;
  const projectId = `project-${id}`;
  const userId = `user-${id}`;

  const org = await prisma.organization.create({
    data: {
      id: orgId,
      name: `User Account Test Org ${id}`,
      aiFeaturesEnabled,
    },
  });
  const project = await prisma.project.create({
    data: {
      id: projectId,
      orgId,
      name: `User Account Test Project ${id}`,
    },
  });
  const user = await prisma.user.create({
    data: {
      id: userId,
      email: `${userId}@${emailDomain}`,
      name: "User Account Test User",
      featureFlags,
    },
  });

  const session: Session = createSession({
    user: {
      id: user.id,
      email: user.email,
      v4BetaEnabled: false,
      name: user.name,
      featureFlags: testFeatureFlags({
        internalFeatures: !featureFlags.includes(
          getFeaturePreviewOptOutFlag(INTERNAL_FEATURE_FLAG),
        ),
        sessionViewV2: featureFlags.includes("sessionViewV2"),
        sessionViewV2Timeline: featureFlags.includes("sessionViewV2Timeline"),
        templateFlag: featureFlags.includes("templateFlag"),
      }),
    },
    organizations: [
      {
        id: org.id,
        name: org.name,
        role: "OWNER",
        plan,
        aiFeaturesEnabled: org.aiFeaturesEnabled,
        aiTelemetryEnabled: true,
        projects: includeProjectInSession
          ? [
              {
                id: project.id,
                name: project.name,
                role: "ADMIN",
                retentionDays: null,
                sessionEvalsEnabled,
                createdAt: project.createdAt.toISOString(),
              },
            ]
          : [],
      },
    ],
    environment: { selfHostedInstancePlan: "cloud:enterprise" },
  });

  const ctx = createInnerTRPCContext({ session, headers: {} });

  return {
    orgId,
    projectId,
    userId,
    email: user.email!,
    session,
    caller: testRouter.createCaller({ ...ctx, prisma }),
  };
}

import { env } from "@/src/env.mjs";
import { createUserEmailPassword } from "@/src/features/auth-credentials/lib/credentialsServerUtils";
import { prisma } from "@langfuse/shared/src/db";
import { createApiKey } from "@langfuse/shared/src/server/auth/apiKeys";
import {
  saveOrgMembership,
  saveProjectMembership,
} from "@langfuse/shared/memberships";
import { hasEntitlementBasedOnPlan, CloudConfigSchema } from "@langfuse/shared";
import {
  getOrganizationPlanServerSide,
  getSelfHostedInstancePlanServerSide,
  initializeClickhouseCompatibility,
  logger,
} from "@langfuse/shared/src/server";
import { isPublicSharingDisabledByInstance } from "@/src/ee/features/public-sharing/server/publicSharing";
import {
  OrganizationId,
  ProjectId,
  SystemRoleId,
  UserId,
} from "@langfuse/shared/rbac";

await initializeClickhouseCompatibility();

// Warn if LANGFUSE_INIT_* variables are set but LANGFUSE_INIT_ORG_ID is missing
if (!env.LANGFUSE_INIT_ORG_ID) {
  const setInitVars = [
    env.LANGFUSE_INIT_ORG_NAME && "LANGFUSE_INIT_ORG_NAME",
    env.LANGFUSE_INIT_ORG_CLOUD_PLAN && "LANGFUSE_INIT_ORG_CLOUD_PLAN",
    env.LANGFUSE_INIT_PROJECT_ID && "LANGFUSE_INIT_PROJECT_ID",
    env.LANGFUSE_INIT_PROJECT_NAME && "LANGFUSE_INIT_PROJECT_NAME",
    env.LANGFUSE_INIT_PROJECT_RETENTION && "LANGFUSE_INIT_PROJECT_RETENTION",
    env.LANGFUSE_INIT_PROJECT_PUBLIC_KEY && "LANGFUSE_INIT_PROJECT_PUBLIC_KEY",
    env.LANGFUSE_INIT_PROJECT_SECRET_KEY && "LANGFUSE_INIT_PROJECT_SECRET_KEY",
    env.LANGFUSE_INIT_USER_EMAIL && "LANGFUSE_INIT_USER_EMAIL",
    env.LANGFUSE_INIT_USER_NAME && "LANGFUSE_INIT_USER_NAME",
    env.LANGFUSE_INIT_USER_PASSWORD && "LANGFUSE_INIT_USER_PASSWORD",
  ].filter(Boolean) as string[];

  if (setInitVars.length > 0) {
    logger.warn(
      `[Langfuse Init] LANGFUSE_INIT_ORG_ID is not set but other LANGFUSE_INIT_* variables are configured. ` +
        `The following variables will be ignored: ${setInitVars.join(", ")}. ` +
        `Set LANGFUSE_INIT_ORG_ID to enable initialization.`,
    );
  }
}

if (
  env.LANGFUSE_DISABLE_PUBLIC_SHARING === "true" &&
  !isPublicSharingDisabledByInstance()
) {
  logger.warn(
    "LANGFUSE_DISABLE_PUBLIC_SHARING is set but has no effect: it requires a Langfuse Enterprise license.",
  );
}

if (
  env.LANGFUSE_UI_BOOK_A_CALL_HREF &&
  !hasEntitlementBasedOnPlan({
    plan: getSelfHostedInstancePlanServerSide(),
    entitlement: "self-host-ui-customization",
  })
) {
  logger.warn(
    "LANGFUSE_UI_BOOK_A_CALL_HREF is set but has no effect: it requires a Langfuse Enterprise license.",
  );
}

// Create Organization
if (env.LANGFUSE_INIT_ORG_ID) {
  const cloudConfig = env.LANGFUSE_INIT_ORG_CLOUD_PLAN
    ? CloudConfigSchema.parse({
        plan: env.LANGFUSE_INIT_ORG_CLOUD_PLAN,
      })
    : undefined;

  const org = await prisma.organization.upsert({
    where: { id: env.LANGFUSE_INIT_ORG_ID },
    update: {},
    create: {
      id: env.LANGFUSE_INIT_ORG_ID,
      name: env.LANGFUSE_INIT_ORG_NAME ?? "Provisioned Org",
      cloudConfig,
    },
  });

  // Warn about partial configurations
  const hasPublicKey = Boolean(env.LANGFUSE_INIT_PROJECT_PUBLIC_KEY);
  const hasSecretKey = Boolean(env.LANGFUSE_INIT_PROJECT_SECRET_KEY);
  const hasEmail = Boolean(env.LANGFUSE_INIT_USER_EMAIL);
  const hasPassword = Boolean(env.LANGFUSE_INIT_USER_PASSWORD);

  // Partial API key config
  if (hasPublicKey !== hasSecretKey) {
    const missingKey = hasPublicKey
      ? "LANGFUSE_INIT_PROJECT_SECRET_KEY"
      : "LANGFUSE_INIT_PROJECT_PUBLIC_KEY";
    logger.warn(
      `[Langfuse Init] Partial API key configuration: ${missingKey} is not set. ` +
        `Both LANGFUSE_INIT_PROJECT_PUBLIC_KEY and LANGFUSE_INIT_PROJECT_SECRET_KEY must be set to create API keys.`,
    );
  }

  // API keys without project ID
  if ((hasPublicKey || hasSecretKey) && !env.LANGFUSE_INIT_PROJECT_ID) {
    logger.warn(
      `[Langfuse Init] LANGFUSE_INIT_PROJECT_ID is not set but API key variables are configured. ` +
        `API keys will not be created. Set LANGFUSE_INIT_PROJECT_ID to enable API key creation.`,
    );
  }

  // Partial user config
  if (hasEmail !== hasPassword) {
    const missingVar = hasEmail
      ? "LANGFUSE_INIT_USER_PASSWORD"
      : "LANGFUSE_INIT_USER_EMAIL";
    logger.warn(
      `[Langfuse Init] Partial user configuration: ${missingVar} is not set. ` +
        `Both LANGFUSE_INIT_USER_EMAIL and LANGFUSE_INIT_USER_PASSWORD must be set to create a user.`,
    );
  }

  // Create Project: Org -> Project
  if (env.LANGFUSE_INIT_PROJECT_ID) {
    let retentionDays: number | null = null;
    const hasRetentionEntitlement = hasEntitlementBasedOnPlan({
      plan: getOrganizationPlanServerSide(),
      entitlement: "data-retention",
    });
    if (env.LANGFUSE_INIT_PROJECT_RETENTION && hasRetentionEntitlement) {
      retentionDays = env.LANGFUSE_INIT_PROJECT_RETENTION;
    } else if (env.LANGFUSE_INIT_PROJECT_RETENTION) {
      logger.warn(
        `[Langfuse Init] LANGFUSE_INIT_PROJECT_RETENTION is set but will be ignored: ` +
          `data retention requires a Langfuse Enterprise license (LANGFUSE_EE_LICENSE_KEY). ` +
          `The project is created without a retention period.`,
      );
    }

    await prisma.project.upsert({
      where: { id: env.LANGFUSE_INIT_PROJECT_ID },
      update: {},
      create: {
        id: env.LANGFUSE_INIT_PROJECT_ID,
        name: env.LANGFUSE_INIT_PROJECT_NAME ?? "Provisioned Project",
        orgId: org.id,
        retentionDays,
      },
    });
  }

  // Create User: Org -> User
  let initUserId: string | undefined;
  if (env.LANGFUSE_INIT_USER_EMAIL && env.LANGFUSE_INIT_USER_PASSWORD) {
    const email = env.LANGFUSE_INIT_USER_EMAIL.toLowerCase();
    const existingUser = await prisma.user.findUnique({
      where: { email },
    });

    let userId = existingUser?.id;

    // Create user if it doesn't exist yet
    if (!userId) {
      userId = await createUserEmailPassword(
        email,
        env.LANGFUSE_INIT_USER_PASSWORD,
        env.LANGFUSE_INIT_USER_NAME ?? "Provisioned User",
      );
    }

    initUserId = userId;

    // Create OrgMembership: Org -> OrgMembership <- User
    const orgMembership = await saveOrgMembership(prisma, {
      userId,
      orgId: org.id,
      role: "OWNER",
    });

    // On EE plans with rbac-project-roles, createUserEmailPassword ->
    // createProjectMembershipsOnSignup may have already created a ProjectMembership
    // with LANGFUSE_DEFAULT_PROJECT_ROLE (e.g. VIEWER) before the OrgMembership was
    // set to OWNER above. Correct it to OWNER for the init user on the init project.
    if (
      env.LANGFUSE_INIT_PROJECT_ID &&
      hasEntitlementBasedOnPlan({
        plan: getOrganizationPlanServerSide(cloudConfig),
        entitlement: "rbac-project-roles",
      })
    ) {
      await saveProjectMembership(prisma, {
        orgId: org.id,
        userId,
        orgMembershipId: orgMembership.id,
        projectId: env.LANGFUSE_INIT_PROJECT_ID,
        role: "OWNER",
      });
    }
  }

  // Add API Keys: Project -> API Key. Minted after the user so the provisioned
  // key is attributed to the init user when one is configured.
  if (
    env.LANGFUSE_INIT_PROJECT_ID &&
    env.LANGFUSE_INIT_PROJECT_SECRET_KEY &&
    env.LANGFUSE_INIT_PROJECT_PUBLIC_KEY
  ) {
    const existingApiKey = await prisma.apiKey.findUnique({
      where: { publicKey: env.LANGFUSE_INIT_PROJECT_PUBLIC_KEY },
    });

    // Delete key if project changed
    if (
      existingApiKey &&
      existingApiKey.projectId !== env.LANGFUSE_INIT_PROJECT_ID
    ) {
      await prisma.apiKey.delete({
        where: { publicKey: env.LANGFUSE_INIT_PROJECT_PUBLIC_KEY },
      });
    }

    // Create new key if it doesn't exist or project changed
    if (
      !existingApiKey ||
      existingApiKey.projectId !== env.LANGFUSE_INIT_PROJECT_ID
    ) {
      await createApiKey(prisma, {
        tenant: OrganizationId(env.LANGFUSE_INIT_ORG_ID),
        scope: ProjectId(env.LANGFUSE_INIT_PROJECT_ID),
        role: SystemRoleId("LEGACY_PROJECT_API_KEY"),
        createdBy: initUserId ? UserId(initUserId) : "system",
        name: "Provisioned API Key",
        predefinedKeys: {
          secretKey: env.LANGFUSE_INIT_PROJECT_SECRET_KEY,
          publicKey: env.LANGFUSE_INIT_PROJECT_PUBLIC_KEY,
        },
      });
    }
  }
}

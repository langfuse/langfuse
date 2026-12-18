import { type DefaultSession } from "next-auth";
import {
  type User as PrismaUser,
  type Project as PrismaProject,
  type Organization as PrismaOrganization,
} from "@langfuse/shared/src/db";
import { type Flags } from "@/src/features/feature-flags/types";
import { type AuthorizationContext } from "@/src/features/auth/policy/types";
import { type CloudConfigSchema, type Plan } from "@langfuse/shared";

/**
 * Module augmentation for `next-auth` types. Allows us to add custom properties to the `session`
 * object and keep type safety.
 *
 * @see https://next-auth.js.org/getting-started/typescript#module-augmentation
 */
declare module "next-auth" {
  interface Session extends DefaultSession {
    user:
      | ({
          id: PrismaUser["id"];
          name?: PrismaUser["name"];
          email?: PrismaUser["email"];
          image?: PrismaUser["image"];
          v4BetaEnabled?: boolean;
          canToggleV4?: boolean;
          // Whether this deployment shows the v4 migration UI (sidebar pill,
          // organization-overview chips and banner, panel, status page). Derived
          // from the write mode in the session callback — see
          // isV4UpgradeUiAvailable. This is the gate every migration surface
          // reads, via useV4UpgradeUiEnabled; there is no per-user opt-in.
          v4UpgradeUiAvailable?: boolean;
          canCreateOrganizations: boolean; // default true, allowlist can be set via LANGFUSE_ALLOWED_ORGANIZATION_CREATORS
          organizations: {
            id: PrismaOrganization["id"];
            name: PrismaOrganization["name"];
            supportAccess?: boolean; // granted through a ConductorOne support access request, not a real membership
            cloudConfig: CloudConfigSchema | undefined;
            plan: Plan;
            metadata: Record<string, unknown>;
            aiFeaturesEnabled: boolean;
            aiTelemetryEnabled: boolean;
            // Optional so existing session mocks need not set it; the session
            // callback and the admin org fallback always populate it.
            accessAuditLogEnabled?: boolean;
            // Optional so existing session mocks need not set it.
            publicSharingDisabled?: boolean;
            featureFlags?: Flags;
            projects: {
              id: PrismaProject["id"];
              name: PrismaProject["name"];
              deletedAt: PrismaProject["deletedAt"];
              retentionDays: PrismaProject["retentionDays"];
              hasTraces: PrismaProject["hasTraces"];
              scoreEditsDisabled?: boolean; // scores are read without dedup, so existing scores stay immutable; absent = off
              forceV3Experience?: boolean; // LANGFUSE_FORCE_V3_EXPERIENCE allowlist, resolved server-side; absent = off
              sessionEvalsEnabled?: boolean; // LANGFUSE_SESSION_EVALS_ENABLED_PROJECT_IDS allowlist, resolved server-side; absent = off
              metadata: Record<string, unknown>;
              createdAt: string; // iso datetime string — JWT does not support Date objects
            }[];
          }[];
          featureFlags: Flags;
          hasPassword?: boolean;
        } & DefaultSession["user"])
      | null; // null if user does not exist anymore in the database but has active jwt

    principal?: AuthorizationContext["principal"];

    // The user's policy sets; empty when the session has no user.
    policies: AuthorizationContext["policies"];

    environment: {
      // Run-time environment variables that need to be available client-side
      enableExperimentalFeatures: boolean;
      // Instance-wide in-app agent switch. Populated by the session callback.
      // Optional so existing session mocks need not set it.
      inAppAgentEnabled?: boolean;
      // Whether LANGFUSE_AI_FEATURES_PROJECT_ID is set, so Cloud orgs can
      // opt out of product traces. Optional so existing session mocks need
      // not set it.
      aiFeaturesTracingConfigured?: boolean;
      // False only on self-hosted instances without both gateway keys or with
      // LANGFUSE_AI_GATEWAY_DEPLOYED=false; Cloud, development and preview
      // always run a gateway. Optional so
      // existing session mocks need not set it.
      aiGatewayDeployed?: boolean;
      // Whether MCP Gateway is enabled on this instance (development, preview,
      // DEV/STAGING, or LANGFUSE_AI_GATEWAY_MCP_ENABLED=true). Optional so
      // existing session mocks need not set it.
      aiGatewayMcpEnabled?: boolean;
      // Enables features that are only available under an enterprise/commercial license when self-hosting Langfuse
      selfHostedInstancePlan: Plan | null;
      // V4 migration write mode. Mirrors LANGFUSE_MIGRATION_V4_WRITE_MODE so the
      // client can tell whether the legacy traces/observations tables are still
      // written and gate the V4 preview / legacy experiences accordingly.
      // Optional so existing session mocks need not set it; the real session
      // callback always populates it.
      v4WriteMode?: "legacy" | "dual" | "events_only";
      // Role selection requires the scope's rollout flag.
      apiKeyProjectRoleSelectionEnabled?: boolean;
      apiKeyOrgRoleSelectionEnabled?: boolean;
      // Mirrors LANGFUSE_AUDIT_LOG_ACCESS_EVENTS. Optional so existing session
      // mocks need not set it.
      accessAuditLogMode?: "org" | "enforced" | "disabled";
      // LANGFUSE_DISABLE_PUBLIC_SHARING, applied only with an enterprise
      // license. Optional so existing session mocks need not set it.
      publicSharingDisabledByInstance?: boolean;
      batchExportsDisabledByInstance?: boolean;
    };
  }

  // Do not add `interface User extends DefaultUser` here.
  // OAuth provider `profile` callbacks return `User` before the session callback enriches it.
  // App-specific fields therefore belong on `Session.user`.
}

declare module "next-auth/jwt" {
  interface JWT {
    id?: string;
    name?: string | null;
    email?: string | null;
    image?: string | null;
    loginAt?: number;
  }
}

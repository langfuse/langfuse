import type { Session } from "next-auth";

import { env } from "@/src/env.mjs";
import { canReadGatewayModels } from "@/src/features/ai-gateway/fns/canReadGatewayModels";
import {
  hasOrganizationAccess,
  throwIfNoOrganizationAccess,
} from "@/src/features/rbac/utils/checkOrganizationAccess";
import type { AuthedSession } from "@/src/server/api/trpc";
import {
  requireGatewayEnabledForOrganization,
  requireGatewayMcpEnabledForOrganization,
} from "./availability";
import type { GatewayUsageScope } from "./gatewayUsageScope";

export function requireGatewayAdmin(params: {
  session: Session;
  orgId: string;
}) {
  requireGatewayEnabledForOrganization(params.orgId);
  throwIfNoOrganizationAccess({
    session: params.session,
    organizationId: params.orgId,
    scope: "gateway:manage",
  });
}

export function requireGatewayMcpAdmin(params: {
  session: Session;
  orgId: string;
}) {
  requireGatewayMcpEnabledForOrganization(params.orgId);
  throwIfNoOrganizationAccess({
    session: params.session,
    organizationId: params.orgId,
    scope: "gateway:manage",
  });
}

export function requireGatewayMcpRead(params: {
  session: Session;
  orgId: string;
}) {
  requireGatewayMcpEnabledForOrganization(params.orgId);
  requireGatewayRead(params);
}

export function requireGatewayMcpInvoke(params: {
  session: Session;
  orgId: string;
}) {
  requireGatewayMcpEnabledForOrganization(params.orgId);
  requireGatewayInvoke(params);
}

/** Admits organization members with gateway read access, excluding read-only demo viewers. */
export function requireGatewayRead(params: {
  session: Session;
  orgId: string;
}) {
  requireGatewayEnabledForOrganization(params.orgId);
  const canManageGateway = hasOrganizationAccess({
    session: params.session,
    organizationId: params.orgId,
    scope: "gateway:manage",
  });
  const canReadGateway = hasOrganizationAccess({
    session: params.session,
    organizationId: params.orgId,
    scope: "gateway:read",
  });
  if (
    !canReadGatewayModels({
      organizationId: params.orgId,
      demoOrganizationId: env.NEXT_PUBLIC_DEMO_ORG_ID,
      canReadGateway,
      canManageGateway,
    })
  ) {
    throwIfNoOrganizationAccess({
      session: params.session,
      organizationId: params.orgId,
      scope: "gateway:manage",
    });
  }
  throwIfNoOrganizationAccess({
    session: params.session,
    organizationId: params.orgId,
    scope: "gateway:read",
  });
}

/** Admits gateway key owners. */
export function requireGatewayInvoke(params: {
  session: Session;
  orgId: string;
}) {
  requireGatewayEnabledForOrganization(params.orgId);
  throwIfNoOrganizationAccess({
    session: params.session,
    organizationId: params.orgId,
    scope: "gateway:invoke",
  });
}

/** Gateway managers see the whole organization; every other key owner only their own keys and usage. */
export function getGatewayUsageScope(params: {
  session: AuthedSession;
  orgId: string;
}): GatewayUsageScope {
  const canManageGateway = hasOrganizationAccess({
    session: params.session,
    organizationId: params.orgId,
    scope: "gateway:manage",
  });
  return canManageGateway
    ? { scope: "organization" }
    : { scope: "ownUsage", userId: params.session.user.id };
}

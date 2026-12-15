import type { Session } from "next-auth";

import { BaseError, ForbiddenError } from "@langfuse/shared";
import type { PrismaClient } from "@langfuse/shared/src/db";
import type { InAppAgentAvailabilityDecision } from "@langfuse/shared/in-app-agent";
import {
  evaluateInAppAgentAvailabilityForProject,
  getInAppAgentUnavailableErrorMessage,
  shouldDisableCloudInternalTracingForHaloSource,
} from "@langfuse/shared/in-app-agent/server/modelConfig";

import { hasEntitlement } from "@/src/features/entitlements/server/hasEntitlement";

export async function getInAppAgentAvailabilityForUser({
  prisma,
  projectId,
  user,
}: {
  prisma: PrismaClient;
  projectId: string;
  user: NonNullable<Session["user"]>;
}): Promise<{
  hasEntitlement: boolean;
  decision: InAppAgentAvailabilityDecision;
}> {
  const entitled = hasEntitlement({
    entitlement: "in-app-agent",
    sessionUser: user,
    projectId,
  });

  const decision = await evaluateInAppAgentAvailabilityForProject({
    prisma,
    projectId,
  });

  return {
    hasEntitlement: Boolean(entitled),
    decision,
  };
}

export async function assertInAppAgentAvailable({
  prisma,
  projectId,
  user,
  requireRunnableModel = false,
}: {
  prisma: PrismaClient;
  projectId: string;
  user: NonNullable<Session["user"]>;
  requireRunnableModel?: boolean;
}) {
  const decision = await evaluateInAppAgentAvailabilityForProject({
    prisma,
    projectId,
  });

  if (!decision.available && decision.reason === "instance_disabled") {
    throw new BaseError(
      "PreconditionFailedError",
      412,
      "In-app agent is not enabled on this instance.",
      true,
    );
  }

  if (
    !hasEntitlement({
      entitlement: "in-app-agent",
      sessionUser: user,
      projectId,
    })
  ) {
    throw new ForbiddenError(
      "Unauthorized, user does not have access to entitlement: in-app-agent",
    );
  }

  if (!decision.available) {
    if (decision.reason === "ai_features_disabled") {
      throw new ForbiddenError(
        "In-app agent is not enabled for this organization",
      );
    }

    if (
      decision.reason === "project_config_blocked" ||
      decision.reason === "organization_config_blocked"
    ) {
      throw new BaseError(
        "PreconditionFailedError",
        412,
        getInAppAgentUnavailableErrorMessage(decision),
        true,
      );
    }

    if (
      decision.reason === "instance_model_unconfigured" &&
      requireRunnableModel
    ) {
      throw new BaseError(
        "PreconditionFailedError",
        412,
        getInAppAgentUnavailableErrorMessage(decision),
        true,
      );
    }
  }

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      organization: {
        select: {
          id: true,
          cloudConfig: true,
          aiFeaturesEnabled: true,
          aiTelemetryEnabled: true,
        },
      },
    },
  });

  if (!project) {
    throw new ForbiddenError(
      "In-app agent is not enabled for this organization",
    );
  }

  const effectiveAiTelemetryEnabled =
    decision.available &&
    shouldDisableCloudInternalTracingForHaloSource(decision.source)
      ? false
      : project.organization.aiTelemetryEnabled;

  return {
    ...project.organization,
    aiTelemetryEnabled: effectiveAiTelemetryEnabled,
    decision,
  };
}

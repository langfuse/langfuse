import { type NextApiRequest } from "next";
import { env } from "@/src/env.mjs";
import {
  getOrganizationPlanServerSide,
  aiGatewayIngestionApiKey,
  type ApiAccessScopeWithOptionalApiKeyId,
  logger,
} from "@langfuse/shared/src/server";
import {
  CloudConfigSchema,
  PayloadTooLargeError,
  UnauthorizedError,
} from "@langfuse/shared";
import { prisma, type PrismaClient } from "@langfuse/shared/src/db";
import { z } from "zod/v4";

import {
  createEs256JwtVerifier,
  deriveEs256KeyId,
  type JwtRegisteredClaims,
} from "@/src/server/utils/jwt";
import {
  OtelRequestBodyTooLargeError,
  readAndCacheOtelRequestBody,
} from "@/src/server/otel/otelRequestBody";
import { requireGatewayEnabledForOrganization } from "../availability";
import { resolveGatewayJwtKeys } from "./gatewayJwtKeys";
import {
  parseGatewayAuthorizationHeader,
  verifyGatewayRequestSignature,
} from "./gatewayRequestSignatureVerifier";

/** Outlives the gateway's default ten-minute execution ceiling plus upload batching. */
export const GATEWAY_INGESTION_TOKEN_TTL_SECONDS = 15 * 60;
const GATEWAY_INGESTION_PATH = "/api/public/otel/v1/traces";

const GatewayIngestionClaimsSchema = z.strictObject({
  version: z.literal(1),
  organization_id: z.string(),
  project_id: z.string(),
  ingestion_mode: z.enum(["usage", "full"]),
  scope: z.literal("gateway-ingest"),
  exp: z.number().int(),
  iss: z.string(),
  aud: z.string(),
  iat: z.number().int(),
  jti: z.string(),
});

type GatewayIngestionClaims = z.infer<typeof GatewayIngestionClaimsSchema> &
  JwtRegisteredClaims;

type GatewayProjectAuth = {
  validKey: true;
  scope: ApiAccessScopeWithOptionalApiKeyId & {
    projectId: string;
  };
};

function configuredPublicKey(input: {
  keyId: string | undefined;
  publicKey: string | undefined;
  keyIdVariable: string;
  publicKeyVariable: string;
}) {
  if (!input.keyId && !input.publicKey) return [];
  if (!input.keyId || !input.publicKey) {
    throw new Error(
      `${input.keyIdVariable} and ${input.publicKeyVariable} must be set together`,
    );
  }
  return [{ id: input.keyId, publicKey: input.publicKey }];
}

// Every authenticated public API route imports this module, so invalid key
// configuration must disable gateway token verification instead of failing
// the import.
const gatewayIngestionTokenVerifier = (() => {
  try {
    return createGatewayIngestionTokenVerifier();
  } catch (error) {
    logger.error(
      "Invalid AI gateway JWT key configuration; gateway ingestion tokens are not accepted",
      error,
    );
    return undefined;
  }
})();

function createGatewayIngestionTokenVerifier() {
  const current = resolveGatewayJwtKeys({
    privateKey: env.LANGFUSE_AI_GATEWAY_JWT_PRIVATE_KEY,
    publicKey: env.LANGFUSE_AI_GATEWAY_JWT_PUBLIC_KEY,
    keyId: env.LANGFUSE_AI_GATEWAY_JWT_KEY_ID,
  });
  const previousPublicKey = env.LANGFUSE_AI_GATEWAY_JWT_PREVIOUS_PUBLIC_KEY;
  const publicKeys = [
    ...configuredPublicKey({
      keyId: current.keyId,
      publicKey: current.publicKey,
      keyIdVariable: "LANGFUSE_AI_GATEWAY_JWT_KEY_ID",
      publicKeyVariable: "LANGFUSE_AI_GATEWAY_JWT_PUBLIC_KEY",
    }),
    ...configuredPublicKey({
      keyId:
        env.LANGFUSE_AI_GATEWAY_JWT_PREVIOUS_KEY_ID ??
        (previousPublicKey ? deriveEs256KeyId(previousPublicKey) : undefined),
      publicKey: previousPublicKey,
      keyIdVariable: "LANGFUSE_AI_GATEWAY_JWT_PREVIOUS_KEY_ID",
      publicKeyVariable: "LANGFUSE_AI_GATEWAY_JWT_PREVIOUS_PUBLIC_KEY",
    }),
  ];

  return publicKeys.length > 0
    ? createEs256JwtVerifier({
        issuer: env.LANGFUSE_AI_GATEWAY_JWT_ISSUER,
        audience: env.LANGFUSE_AI_GATEWAY_JWT_AUDIENCE,
        publicKeys,
        claimsSchema: GatewayIngestionClaimsSchema,
      })
    : undefined;
}

export async function verifyGatewayIngestionAuthorization(
  req: NextApiRequest,
  database: PrismaClient = prisma,
): Promise<GatewayProjectAuth | null> {
  const [scheme, token, ...additionalParts] = (req.headers.authorization ?? "")
    .trim()
    .split(/\s+/);
  if (scheme !== "Bearer" || !token || additionalParts.length > 0) return null;
  if (token.split(".").length !== 3) return null;

  // On a deployment without gateway signing keys this path is inert: fall
  // through so the regular API-key verifier still gets to see the header.
  if (!gatewayIngestionTokenVerifier) return null;

  const gatewayAuthorization = req.headers["langfuse-gateway-authorization"];
  const serviceKeys = [
    ...(env.LANGFUSE_AI_GATEWAY_SERVICE_KEY
      ? [env.LANGFUSE_AI_GATEWAY_SERVICE_KEY]
      : []),
    ...(env.LANGFUSE_AI_GATEWAY_SERVICE_KEY_PREVIOUS
      ? [env.LANGFUSE_AI_GATEWAY_SERVICE_KEY_PREVIOUS]
      : []),
  ];
  const parsedAuth = parseGatewayAuthorizationHeader(gatewayAuthorization);
  if (!parsedAuth || serviceKeys.length === 0) {
    throw new UnauthorizedError("Invalid gateway ingestion authorization");
  }

  // Verify the ES256 JWT before reading the potentially multi-MiB OTLP body so
  // unauthenticated callers cannot force body buffering.
  let claims: GatewayIngestionClaims;
  try {
    claims = gatewayIngestionTokenVerifier.verify({ token });
  } catch {
    throw new UnauthorizedError("Invalid gateway ingestion token");
  }

  let rawBody: Buffer | undefined;
  if (parsedAuth.version === 2) {
    try {
      rawBody = await readAndCacheOtelRequestBody(
        req,
        env.LANGFUSE_OTEL_INGESTION_MAX_BODY_BYTES,
      );
    } catch (error) {
      if (error instanceof OtelRequestBodyTooLargeError) {
        req.resume();
        throw new PayloadTooLargeError(error.message);
      }
      throw new UnauthorizedError("Invalid gateway ingestion authorization");
    }
  }

  if (
    !verifyGatewayRequestSignature(
      {
        credential: token,
        gatewayAuthorization,
        method: req.method ?? "",
        routePath: GATEWAY_INGESTION_PATH,
        requestUrl: req.url,
        rawBody,
      },
      serviceKeys,
    )
  ) {
    throw new UnauthorizedError("Invalid gateway ingestion authorization");
  }
  requireGatewayEnabledForOrganization(claims.organization_id);

  const project = await database.project.findFirst({
    where: {
      id: claims.project_id,
      orgId: claims.organization_id,
      deletedAt: null,
    },
    select: {
      id: true,
      organization: {
        select: {
          id: true,
          cloudConfig: true,
          accessAuditLogEnabled: true,
        },
      },
    },
  });
  if (!project) {
    throw new UnauthorizedError("Invalid gateway ingestion token project");
  }

  const parsedCloudConfig = CloudConfigSchema.safeParse(
    project.organization.cloudConfig ?? {},
  );
  if (!parsedCloudConfig.success) {
    throw new UnauthorizedError("Invalid gateway ingestion token project");
  }
  const cloudConfig = project.organization.cloudConfig
    ? parsedCloudConfig.data
    : undefined;

  return {
    validKey: true,
    scope: {
      projectId: project.id,
      orgId: project.organization.id,
      plan: getOrganizationPlanServerSide(cloudConfig),
      rateLimitOverrides: cloudConfig?.rateLimitOverrides ?? [],
      publicKey: aiGatewayIngestionApiKey(claims.jti),
      // AI gateway OTLP exports stay accepted even when an org's free-tier
      // ingestion is suspended so gateway traces are not dropped.
      isIngestionSuspended: false,
      isInAppAgentKey: false,
      accessAuditLogEnabled: project.organization.accessAuditLogEnabled,
    },
  };
}

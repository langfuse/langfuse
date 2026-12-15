import { type NextApiRequest, type NextApiResponse } from "next";
import { z } from "zod";

import { prisma, type OAuthClient } from "@langfuse/shared/src/db";
import { logger } from "@langfuse/shared/src/server";

import { AdminApiAuthService } from "@/src/ee/features/admin-api/server/adminApiAuth";
import {
  generateClientCredentials,
  toClientMetadata,
} from "@/src/features/oauth/server/clients";
import {
  hashOAuthCredential,
  isOAuthServerEnabled,
} from "@/src/features/oauth/server/config";
import { clientMetadataError } from "@/src/features/oauth/server/provider";
import { isAdminRedirectUri } from "@/src/features/oauth/server/redirectUris";
import { isApiScope } from "@/src/features/oauth/scopes";

const CreateClientSchema = z.object({
  name: z.string().trim().min(1).max(200),
  redirectUris: z
    .array(
      z
        .string()
        .max(2000)
        .refine(
          isAdminRedirectUri,
          "Use https or loopback http, or an app scheme for a public client",
        ),
    )
    .min(1)
    .max(20),
  allowedScopes: z
    .array(z.string().refine(isApiScope, "Unknown Langfuse API scope"))
    .min(1),
  confidential: z.boolean().default(false),
  verified: z.boolean().default(false),
});

const CLIENT_SELECT = {
  clientId: true,
  registration: true,
  name: true,
  redirectUris: true,
  allowedScopes: true,
  clientSecretHash: true,
  isVerified: true,
  createdAt: true,
} as const;

function toResponse(client: Pick<OAuthClient, keyof typeof CLIENT_SELECT>) {
  return {
    clientId: client.clientId,
    registration: client.registration,
    name: client.name,
    redirectUris: client.redirectUris,
    allowedScopes: client.allowedScopes,
    confidential: client.clientSecretHash !== null,
    verified: client.isVerified,
    createdAt: client.createdAt,
  };
}

/**
 * Lists OAuth clients (GET), including the ones known by their metadata
 * document that users approved, and registers clients (POST). A confidential
 * client's secret is returned once, in the POST response.
 */
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  if (req.method !== "GET" && req.method !== "POST") {
    res.status(405).json({ error: "Method Not Allowed" });
    return;
  }
  if (
    !AdminApiAuthService.handleAdminAuth(req, res, {
      isAllowedOnLangfuseCloud: true,
    })
  ) {
    return;
  }
  if (!isOAuthServerEnabled()) {
    res.status(404).json({ error: "The OAuth server is not enabled" });
    return;
  }

  if (req.method === "GET") {
    const clients = await prisma.oAuthClient.findMany({
      select: CLIENT_SELECT,
      orderBy: { createdAt: "desc" },
    });
    res.status(200).json({ data: clients.map(toResponse) });
    return;
  }

  const parsed = CreateClientSchema.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ error: "Invalid request", details: parsed.error.issues });
    return;
  }
  const { clientId, clientSecret } = generateClientCredentials(
    parsed.data.confidential,
  );
  const data = {
    clientId,
    registration: "ADMIN" as const,
    clientSecretHash: clientSecret ? hashOAuthCredential(clientSecret) : null,
    name: parsed.data.name,
    redirectUris: parsed.data.redirectUris,
    allowedScopes: parsed.data.allowedScopes,
    isVerified: parsed.data.verified,
  };

  const invalid = await clientMetadataError(toClientMetadata(data));
  if (invalid !== undefined) {
    res.status(400).json({ error: "Invalid client", details: invalid });
    return;
  }

  const client = await prisma.oAuthClient.create({
    data,
    select: CLIENT_SELECT,
  });
  logger.info("OAuth client registered", { clientId });
  res.status(201).json({ ...toResponse(client), clientSecret });
}

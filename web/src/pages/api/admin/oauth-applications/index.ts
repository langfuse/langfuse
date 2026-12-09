import { type NextApiRequest, type NextApiResponse } from "next";
import { z } from "zod";

import { prisma } from "@langfuse/shared/src/db";
import { logger } from "@langfuse/shared/src/server";

import { AdminApiAuthService } from "@/src/ee/features/admin-api/server/adminApiAuth";
import {
  generateOAuthApplicationCredentials,
  hashClientSecret,
  toClientMetadata,
} from "@/src/features/oauth/server/applications";
import { isOAuthServerEnabled } from "@/src/features/oauth/server/config";
import { getOAuthProvider } from "@/src/features/oauth/server/provider";
import { isAdminRedirectUri } from "@/src/features/oauth/server/redirectUris";
import { isApiScope } from "@/src/features/oauth/scopes";

const CreateApplicationSchema = z.object({
  name: z.string().trim().min(1).max(200),
  redirectUris: z
    .array(
      z
        .string()
        .max(2000)
        .refine(
          isAdminRedirectUri,
          "Use https, an app scheme or loopback http",
        ),
    )
    .min(1)
    .max(20),
  scopes: z
    .array(z.string().refine(isApiScope, "Unknown Langfuse API scope"))
    .default([]),
  confidential: z.boolean().default(true),
  firstParty: z.boolean().default(false),
});

const APPLICATION_SELECT = {
  clientId: true,
  name: true,
  redirectUris: true,
  scopes: true,
  clientSecretHash: true,
  isFirstParty: true,
  createdAt: true,
} as const;

function toResponse(application: {
  clientId: string;
  name: string;
  redirectUris: string[];
  scopes: string[];
  clientSecretHash: string | null;
  isFirstParty: boolean;
  createdAt: Date;
}) {
  return {
    clientId: application.clientId,
    name: application.name,
    redirectUris: application.redirectUris,
    scopes: application.scopes,
    confidential: application.clientSecretHash !== null,
    firstParty: application.isFirstParty,
    createdAt: application.createdAt,
  };
}

/**
 * Registers OAuth applications (GET lists, POST creates). A confidential
 * application's secret is returned once, in the POST response. `firstParty`
 * marks one of Langfuse's own applications as verified on the consent page.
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
    const applications = await prisma.oAuthApplication.findMany({
      select: APPLICATION_SELECT,
      orderBy: { createdAt: "desc" },
    });
    res.status(200).json({ data: applications.map(toResponse) });
    return;
  }

  const parsed = CreateApplicationSchema.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ error: "Invalid request", details: parsed.error.issues });
    return;
  }
  const { clientId, clientSecret } = generateOAuthApplicationCredentials(
    parsed.data.confidential,
  );
  const data = {
    clientId,
    clientSecretHash: clientSecret
      ? await hashClientSecret(clientSecret)
      : null,
    name: parsed.data.name,
    redirectUris: parsed.data.redirectUris,
    scopes: parsed.data.scopes,
    isFirstParty: parsed.data.firstParty,
  };

  const provider = await getOAuthProvider();
  try {
    await provider.Client.validate(toClientMetadata(data));
  } catch (error) {
    const description =
      (error as { error_description?: string }).error_description ??
      "Invalid client metadata";
    res
      .status(400)
      .json({ error: "Invalid application", details: description });
    return;
  }

  const application = await prisma.oAuthApplication.create({
    data,
    select: APPLICATION_SELECT,
  });
  logger.info("OAuth application registered", { clientId });
  res.status(201).json({ ...toResponse(application), clientSecret });
}

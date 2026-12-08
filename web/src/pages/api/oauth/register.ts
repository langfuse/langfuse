import { type NextApiRequest, type NextApiResponse } from "next";
import { z } from "zod";

import { prisma } from "@langfuse/shared/src/db";
import { logger } from "@langfuse/shared/src/server";

import {
  generateOAuthApplicationCredentials,
  toClientMetadata,
} from "@/src/features/oauth/server/applications";
import { isOAuthServerEnabled } from "@/src/features/oauth/server/config";
import { getOAuthProvider } from "@/src/features/oauth/server/provider";
import { isRegistrableRedirectUri } from "@/src/features/oauth/server/redirectUris";
import { MCP_CLIENT_SCOPES } from "@/src/features/oauth/scopes";

const GRANT_TYPES = ["authorization_code", "refresh_token"];

const RegistrationSchema = z.object({
  redirect_uris: z
    .array(
      z.string().max(2000).refine(isRegistrableRedirectUri, {
        message:
          "Use a loopback callback, a private-use scheme, or a supported hosted client callback",
      }),
    )
    .min(1)
    .max(10),
  client_name: z.string().trim().max(200).optional(),
  grant_types: z
    .array(z.string())
    .refine((types) => types.every((type) => GRANT_TYPES.includes(type)), {
      message: "Only authorization_code and refresh_token are supported",
    })
    .optional(),
  response_types: z
    .array(z.literal("code"), {
      message: "Only the code response type is supported",
    })
    .optional(),
});

function registrationError(
  res: NextApiResponse,
  error: "invalid_redirect_uri" | "invalid_client_metadata",
  description: string,
) {
  res.status(400).json({ error, error_description: description });
}

/**
 * Dynamic client registration (RFC 7591) for MCP clients. Every client is a
 * public client that authenticates with PKCE only, whatever authentication
 * method it asks for, may only use loopback, private-use scheme or known hosted
 * callbacks, and may request at most the scopes the MCP tools need.
 */
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "content-type");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }
  if (!isOAuthServerEnabled()) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST, OPTIONS");
    res.status(405).json({ error: "invalid_request" });
    return;
  }

  const parsed = RegistrationSchema.safeParse(req.body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    registrationError(
      res,
      issue?.path[0] === "redirect_uris"
        ? "invalid_redirect_uri"
        : "invalid_client_metadata",
      issue?.message ?? "Invalid client metadata",
    );
    return;
  }

  const { clientId } = generateOAuthApplicationCredentials(false);
  const data = {
    clientId,
    clientSecretHash: null,
    name: parsed.data.client_name || "MCP client",
    redirectUris: parsed.data.redirect_uris,
    scopes: MCP_CLIENT_SCOPES,
  };
  const provider = await getOAuthProvider();
  try {
    await provider.Client.validate(toClientMetadata(data));
  } catch (error) {
    registrationError(
      res,
      "invalid_client_metadata",
      (error as { error_description?: string }).error_description ??
        "Invalid client metadata",
    );
    return;
  }

  const application = await prisma.oAuthApplication.create({ data });
  logger.info("OAuth client registered itself", { clientId });
  res.status(201).json({
    client_id: application.clientId,
    client_id_issued_at: Math.floor(application.createdAt.getTime() / 1000),
    client_name: application.name,
    redirect_uris: application.redirectUris,
    grant_types: GRANT_TYPES,
    response_types: ["code"],
    token_endpoint_auth_method: "none",
    scope: application.scopes.join(" "),
  });
}

import { type NextApiHandler, type NextApiRequest } from "next";
import { z } from "zod";

import { getIssuer, isOAuthServerEnabled } from "./config";
import { type ConsentDecision } from "./interaction";

/**
 * oauthApiRoute serves an API route of the OAuth server, which is not found
 * while the server is off. Given a method, it answers any other with 405.
 */
export function oauthApiRoute(
  handler: NextApiHandler,
  method?: "GET" | "POST",
): NextApiHandler {
  return async (req, res) => {
    if (!isOAuthServerEnabled()) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    if (method && req.method !== method) {
      res.setHeader("Allow", method);
      res.status(405).json({ error: "method_not_allowed" });
      return;
    }
    await handler(req, res);
  };
}

/**
 * isSameOriginJson tells a request from Langfuse's own pages: cross-site pages
 * cannot send a JSON body without a CORS preflight, which the interaction
 * routes do not answer, and browsers always send Origin on POST.
 */
export function isSameOriginJson(req: NextApiRequest): boolean {
  return (
    req.headers.origin === new URL(getIssuer()).origin &&
    (req.headers["content-type"] ?? "").startsWith("application/json")
  );
}

export const InteractionQuerySchema = z.object({ uid: z.string() });

/** ProtectedResourceQuerySchema reads the path after the well-known segment, which the rewrite passes segment by segment. */
export const ProtectedResourceQuerySchema = z.object({
  path: z
    .union([z.string(), z.array(z.string())])
    .default([])
    .transform((segments) => `/${[segments].flat().join("/")}`),
});

export const ConsentDecisionSchema = z.discriminatedUnion("approve", [
  z.object({
    approve: z.literal(true),
    organizationId: z.string().min(1),
    scopes: z.array(z.string()).min(1).max(100),
  }),
  z.object({ approve: z.literal(false) }),
]) satisfies z.ZodType<ConsentDecision>;

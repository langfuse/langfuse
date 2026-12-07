import { ForbiddenError } from "@langfuse/shared";
import { logger } from "@langfuse/shared/src/server";
import { type NextApiRequest, type NextApiResponse } from "next";
import { errors } from "oidc-provider";
import { z } from "zod";

import { getServerAuthSession } from "@/src/server/auth";

import { consentPagePath, getIssuer, isOAuthServerEnabled } from "./config";
import { InteractionMismatchError } from "./interaction";

/** InteractionErrorCode is what the consent page is told when a step fails; it maps each code to fixed wording. */
export type InteractionErrorCode =
  | "expired"
  | "forbidden"
  | "invalid"
  | "failed";

type InteractionStep<T> = (params: {
  req: NextApiRequest;
  res: NextApiResponse;
  uid: string;
  userId: string;
}) => Promise<T>;

function errorCode(error: unknown): InteractionErrorCode {
  if (
    error instanceof errors.SessionNotFound ||
    error instanceof InteractionMismatchError
  ) {
    return "expired";
  }
  if (error instanceof ForbiddenError) return "forbidden";
  if (error instanceof z.ZodError) return "invalid";
  logger.error("OAuth interaction failed", error);
  return "failed";
}

const ERROR_STATUS: Record<InteractionErrorCode, number> = {
  expired: 410,
  forbidden: 403,
  invalid: 400,
  failed: 500,
};

function allowedMethod(
  req: NextApiRequest,
  res: NextApiResponse,
  method: "GET" | "POST",
): boolean {
  if (!isOAuthServerEnabled()) {
    res.status(404).json({ message: "The OAuth server is not enabled" });
    return false;
  }
  if (req.method !== method) {
    res.setHeader("Allow", method);
    res.status(405).json({ message: "Method not allowed" });
    return false;
  }
  res.setHeader("Cache-Control", "no-store");
  return true;
}

/**
 * isSameOriginJson tells whether a POST is a JSON request from a Langfuse
 * page. Cross-site pages cannot send a JSON body without a CORS preflight,
 * which these routes do not answer, and browsers always send Origin on POST.
 */
function isSameOriginJson(req: NextApiRequest): boolean {
  return (
    req.headers.origin === new URL(getIssuer()).origin &&
    (req.headers["content-type"] ?? "").startsWith("application/json")
  );
}

/**
 * interactionJsonRoute runs a step of an interaction for the signed-in user's
 * consent page and answers with JSON: a read-only question for GET, the
 * user's answer for POST.
 */
export function interactionJsonRoute<T>(
  method: "GET" | "POST",
  step: InteractionStep<T>,
) {
  return async (req: NextApiRequest, res: NextApiResponse) => {
    if (!allowedMethod(req, res, method)) return;
    if (method === "POST" && !isSameOriginJson(req)) {
      res.status(403).json({ message: "Cross-origin request" });
      return;
    }
    const session = await getServerAuthSession({ req, res });
    if (!session?.user) {
      res.status(401).json({ error: "unauthenticated" });
      return;
    }
    try {
      const body = await step({
        req,
        res,
        uid: String(req.query.uid),
        userId: session.user.id,
      });
      res.status(200).json(body);
    } catch (error) {
      const code = errorCode(error);
      res.status(ERROR_STATUS[code]).json({ error: code });
    }
  };
}

/**
 * interactionRedirectRoute runs a step of an interaction as a browser
 * navigation and redirects to the URL the step returns. Signed-out users and
 * failures go to the consent page, which signs the user in or explains the
 * error.
 */
export function interactionRedirectRoute(step: InteractionStep<string>) {
  return async (req: NextApiRequest, res: NextApiResponse) => {
    if (!allowedMethod(req, res, "GET")) return;
    const uid = String(req.query.uid);
    const consentPage = consentPagePath(encodeURIComponent(uid));
    const session = await getServerAuthSession({ req, res });
    if (!session?.user) {
      res.redirect(303, consentPage);
      return;
    }
    let location: string;
    try {
      location = await step({ req, res, uid, userId: session.user.id });
    } catch (error) {
      location = `${consentPage}?error=${errorCode(error)}`;
    }
    res.redirect(303, location);
  };
}

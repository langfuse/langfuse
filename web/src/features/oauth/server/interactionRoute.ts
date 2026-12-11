import { ForbiddenError } from "@langfuse/shared";
import { logger } from "@langfuse/shared/src/server";
import { type NextApiRequest, type NextApiResponse } from "next";
import { errors } from "oidc-provider";
import { z } from "zod";

import { getServerAuthSession } from "@/src/server/auth";

import {
  consentPagePath,
  getIssuer,
  isOAuthServerEnabled,
  OAUTH_MOUNT_PATH,
  withBasePath,
} from "./config";
import { InteractionMismatchError } from "./interaction";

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

// Cross-site pages cannot send a JSON body without a CORS preflight, which
// these routes do not answer, and browsers always send Origin on POST.
function isSameOriginJson(req: NextApiRequest): boolean {
  return (
    req.headers.origin === new URL(getIssuer()).origin &&
    (req.headers["content-type"] ?? "").startsWith("application/json")
  );
}

/** interactionJsonRoute serves the consent page's requests for the signed-in user. */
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
      if (code === "failed") logger.error("OAuth interaction failed", error);
      res.status(ERROR_STATUS[code]).json({ error: code });
    }
  };
}

/** interactionRedirectRoute runs a step as a browser navigation; signed-out users sign in and come back here. */
export function interactionRedirectRoute(step: InteractionStep<string>) {
  return async (req: NextApiRequest, res: NextApiResponse) => {
    if (!allowedMethod(req, res, "GET")) return;
    const uid = encodeURIComponent(String(req.query.uid));
    const session = await getServerAuthSession({ req, res });
    if (!session?.user) {
      const targetPath = `${OAUTH_MOUNT_PATH}/interaction/${uid}`;
      res.redirect(
        303,
        withBasePath(
          `/auth/sign-in?targetPath=${encodeURIComponent(targetPath)}`,
        ),
      );
      return;
    }
    let location: string;
    try {
      location = await step({
        req,
        res,
        uid: String(req.query.uid),
        userId: session.user.id,
      });
    } catch (error) {
      if (errorCode(error) === "failed") {
        logger.error("OAuth interaction failed", error);
      }
      location = consentPagePath(uid);
    }
    res.redirect(303, location);
  };
}

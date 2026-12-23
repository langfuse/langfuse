import { ForbiddenError } from "@langfuse/shared";
import { logger } from "@langfuse/shared/src/server";
import {
  type NextApiHandler,
  type NextApiRequest,
  type NextApiResponse,
} from "next";
import { errors } from "oidc-provider";
import { z } from "zod";

import { getServerAuthSession } from "@/src/server/auth";

import { InteractionMismatchError } from "./consent";
import {
  consentPagePath,
  interactionPath,
  isOAuthServerEnabled,
  withBasePath,
} from "./utils";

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

const UidQuerySchema = z.object({ uid: z.string() });

const ERROR_STATUS = {
  expired: 410,
  forbidden: 403,
  invalid: 400,
  failed: 500,
};

/** InteractionErrorCode tells the consent page why a step failed. */
export type InteractionErrorCode = keyof typeof ERROR_STATUS;

type InteractionStep<T> = (
  http: { req: NextApiRequest; res: NextApiResponse },
  uid: string,
  userId: string,
) => Promise<T>;

/** reportFailure names why a step failed, and logs the failures users do not cause. */
function reportFailure(error: unknown): InteractionErrorCode {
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

/** interactionJsonRoute serves the consent page's requests for the signed-in user. */
export function interactionJsonRoute<T>(
  method: "GET" | "POST",
  step: InteractionStep<T>,
) {
  return oauthApiRoute(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const { uid } = UidQuerySchema.parse(req.query);
    const userId = (await getServerAuthSession({ req, res }))?.user?.id;
    if (!userId) {
      res.status(401).json({ error: "unauthenticated" });
      return;
    }
    try {
      res.status(200).json(await step({ req, res }, uid, userId));
    } catch (error) {
      const code = reportFailure(error);
      res.status(ERROR_STATUS[code]).json({ error: code });
    }
  }, method);
}

/** interactionRedirectRoute runs a step as a browser navigation: signed-out users sign in and come back, and a failed step leaves the consent page to say why. */
export function interactionRedirectRoute(step: InteractionStep<string>) {
  return oauthApiRoute(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const { uid } = UidQuerySchema.parse(req.query);
    const userId = (await getServerAuthSession({ req, res }))?.user?.id;
    if (!userId) {
      const target = encodeURIComponent(interactionPath(uid));
      res.redirect(303, withBasePath(`/auth/sign-in?targetPath=${target}`));
      return;
    }
    const location = await step({ req, res }, uid, userId).catch(
      (error: unknown) => {
        reportFailure(error);
        return consentPagePath(uid);
      },
    );
    res.redirect(303, location);
  }, "GET");
}

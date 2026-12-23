import { ForbiddenError } from "@langfuse/shared";
import { type NextApiRequest } from "next";
import { z } from "zod";

import { getIssuer } from "@/src/features/oauth/server/config";
import { decideInteraction } from "@/src/features/oauth/server/interaction";
import { interactionJsonRoute } from "@/src/features/oauth/server/interactionRoute";

const DecisionSchema = z.discriminatedUnion("approve", [
  z.object({
    approve: z.literal(true),
    organizationId: z.string().min(1),
    scopes: z.array(z.string()).min(1).max(100),
  }),
  z.object({ approve: z.literal(false) }),
]);

/**
 * isSameOriginJson tells a request from Langfuse's own pages: cross-site pages
 * cannot send a JSON body without a CORS preflight, which this route does not
 * answer, and browsers always send Origin on POST.
 */
function isSameOriginJson(req: NextApiRequest): boolean {
  return (
    req.headers.origin === new URL(getIssuer()).origin &&
    (req.headers["content-type"] ?? "").startsWith("application/json")
  );
}

// The page navigates to `redirectTo` itself: a form post would not work, as the
// CSP form-action applies to every redirect after it, including the last one to
// the application.
export default interactionJsonRoute("POST", async (http, uid, userId) => {
  if (!isSameOriginJson(http.req)) {
    throw new ForbiddenError("Only the consent page can answer");
  }
  const decision = DecisionSchema.parse(http.req.body);
  return { redirectTo: await decideInteraction(http, uid, userId, decision) };
});

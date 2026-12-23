import { ForbiddenError } from "@langfuse/shared";

import {
  ConsentDecisionSchema,
  isSameOriginJson,
} from "@/src/features/oauth/server/apiRoute";
import { decideInteraction } from "@/src/features/oauth/server/interaction";
import { interactionJsonRoute } from "@/src/features/oauth/server/interactionRoute";

// The page navigates to `redirectTo` itself: a form post would not work, as the
// CSP form-action applies to every redirect after it, including the last one to
// the application.
export default interactionJsonRoute("POST", async (http, uid, userId) => {
  if (!isSameOriginJson(http.req)) {
    throw new ForbiddenError("Only the consent page can answer");
  }
  const decision = ConsentDecisionSchema.parse(http.req.body);
  return { redirectTo: await decideInteraction(http, uid, userId, decision) };
});

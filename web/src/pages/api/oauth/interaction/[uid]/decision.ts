import { z } from "zod";

import { decideInteraction } from "@/src/features/oauth/server/interaction";
import { interactionJsonRoute } from "@/src/features/oauth/server/interactionRoute";

const DecisionSchema = z.discriminatedUnion("approve", [
  z.object({
    approve: z.literal(true),
    projectId: z.string().min(1).optional(),
  }),
  z.object({ approve: z.literal(false) }),
]);

/**
 * The consent page navigates to `redirectTo` itself. Answering with a
 * redirect would not work: browsers apply the page's CSP form-action to every
 * redirect after a form post, and the last one goes to the application.
 */
export default interactionJsonRoute(
  "POST",
  async ({ req, res, uid, userId }) => ({
    redirectTo: await decideInteraction(
      { req, res },
      uid,
      userId,
      DecisionSchema.parse(req.body),
    ),
  }),
);

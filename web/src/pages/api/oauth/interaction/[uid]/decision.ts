import { z } from "zod";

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

// The page navigates to `redirectTo` itself: a form post would not work, as the
// CSP form-action applies to every redirect after it, including the last one to
// the application.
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

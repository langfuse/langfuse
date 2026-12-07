import { z } from "zod";

import { decideInteraction } from "@/src/features/oauth/server/interaction";
import { interactionRedirectRoute } from "@/src/features/oauth/server/interactionRoute";

// The consent page posts this as a form.
const DecisionSchema = z
  .object({
    approve: z.enum(["true", "false"]),
    projectId: z.string().min(1).optional(),
  })
  .transform(({ approve, projectId }) =>
    approve === "true"
      ? { approve: true as const, projectId }
      : { approve: false as const },
  );

export default interactionRedirectRoute(
  "POST",
  async ({ req, res, uid, userId }) =>
    decideInteraction(
      { req, res },
      uid,
      userId,
      DecisionSchema.parse(req.body),
    ),
);

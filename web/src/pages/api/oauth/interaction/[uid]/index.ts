import { resumeInteraction } from "@/src/features/oauth/server/interaction";
import { interactionRedirectRoute } from "@/src/features/oauth/server/interactionRoute";

// The provider's interaction cookie is scoped to this path, so the consent
// page's requests go to endpoints below it.
export default interactionRedirectRoute(({ req, res, uid, userId }) =>
  resumeInteraction({ req, res }, uid, userId),
);

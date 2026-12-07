import { resumeInteraction } from "@/src/features/oauth/server/interaction";
import { interactionRedirectRoute } from "@/src/features/oauth/server/interactionRoute";

/**
 * The provider sends the browser here, setting its interaction cookie for this
 * path. The consent page calls the sibling endpoints below this path, which
 * receive that cookie.
 */
export default interactionRedirectRoute("GET", ({ req, res, uid, userId }) =>
  resumeInteraction({ req, res }, uid, userId),
);

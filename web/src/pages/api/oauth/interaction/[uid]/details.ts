import { readInteraction } from "@/src/features/oauth/server/interaction";
import { interactionJsonRoute } from "@/src/features/oauth/server/interactionRoute";

export default interactionJsonRoute(({ req, res, uid, userId }) =>
  readInteraction({ req, res }, uid, userId),
);

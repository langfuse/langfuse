import { readConsentRequest } from "@/src/features/oauth/server/interaction";
import { interactionJsonRoute } from "@/src/features/oauth/server/interactionRoute";

export default interactionJsonRoute("GET", ({ req, res, uid, userId }) =>
  readConsentRequest({ req, res }, uid, userId),
);

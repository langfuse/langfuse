import { readConsentRequest } from "@/src/features/oauth/server/consent";
import { interactionJsonRoute } from "@/src/features/oauth/server/http";

export default interactionJsonRoute("GET", readConsentRequest);

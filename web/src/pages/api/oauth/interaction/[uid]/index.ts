import { resumeInteraction } from "@/src/features/oauth/server/consent";
import { interactionRedirectRoute } from "@/src/features/oauth/server/http";

// The provider's interaction cookie is scoped to this path, so the consent
// page's requests go to endpoints below it.
export default interactionRedirectRoute(resumeInteraction);

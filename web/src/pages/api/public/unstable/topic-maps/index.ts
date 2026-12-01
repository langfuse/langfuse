import {
  createUnstablePublicApiRoute,
  withUnstablePublicApiMiddlewares,
} from "@/src/features/public-api/server/unstable-public-api-route";
import {
  GetUnstableTopicMapsQuery,
  GetUnstableTopicMapsResponse,
} from "@/src/features/public-api/types/unstable-topics";
import { listPublicTopicMaps } from "@/src/features/topics/server/publicApi";

export default withUnstablePublicApiMiddlewares({
  GET: createUnstablePublicApiRoute({
    name: "List Unstable Topic Maps",
    action: "topics:read",
    querySchema: GetUnstableTopicMapsQuery,
    responseSchema: GetUnstableTopicMapsResponse,
    fn: ({ query, auth }) =>
      listPublicTopicMaps({ projectId: auth.scope.projectId, ...query }),
  }),
});

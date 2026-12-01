import {
  createUnstablePublicApiRoute,
  withUnstablePublicApiMiddlewares,
} from "@/src/features/public-api/server/unstable-public-api-route";
import {
  GetUnstableTopicMapResponse,
  TopicMapIdQuery,
} from "@/src/features/public-api/types/unstable-topics";
import { getPublicTopicMap } from "@/src/features/topics/server/publicApi";

export default withUnstablePublicApiMiddlewares({
  GET: createUnstablePublicApiRoute({
    name: "Get Unstable Topic Map",
    action: "topics:read",
    querySchema: TopicMapIdQuery,
    responseSchema: GetUnstableTopicMapResponse,
    fn: ({ query, auth }) =>
      getPublicTopicMap({ projectId: auth.scope.projectId, ...query }),
  }),
});

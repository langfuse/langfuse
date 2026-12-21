import {
  createUnstablePublicApiRoute,
  withUnstablePublicApiMiddlewares,
} from "@/src/features/public-api/server/unstable-public-api-route";
import {
  GetUnstableTopicMapsQuery,
  GetUnstableTopicMapsResponse,
  GetUnstableTopicMapResponse,
} from "@/src/features/public-api/types/unstable-topics";
import { CreateTopicMapBody } from "@/src/features/public-api/types/unstable-topic-management";
import { createTopicMap } from "@/src/features/topics/server/management";
import { topicsActor } from "@/src/features/topics/server/publicActor";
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
  POST: createUnstablePublicApiRoute({
    name: "Create Unstable Topic Map",
    action: "topics:CUD",
    bodySchema: CreateTopicMapBody,
    responseSchema: GetUnstableTopicMapResponse,
    successStatusCode: 201,
    fn: (params) => createTopicMap(topicsActor(params), params.body),
  }),
});

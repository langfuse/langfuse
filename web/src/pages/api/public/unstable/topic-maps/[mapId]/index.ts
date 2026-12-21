import {
  createUnstablePublicApiRoute,
  withUnstablePublicApiMiddlewares,
} from "@/src/features/public-api/server/unstable-public-api-route";
import {
  GetUnstableTopicMapQuery,
  GetUnstableTopicMapResponse,
  TopicMapIdQuery,
} from "@/src/features/public-api/types/unstable-topics";
import {
  DeleteTopicMapBody,
  DeleteTopicMapResponse,
  UpdateTopicMapBody,
} from "@/src/features/public-api/types/unstable-topic-management";
import {
  deleteTopicMap,
  getTopicMap,
  updateTopicMap,
} from "@/src/features/topics/server/management";
import { topicsActor } from "@/src/features/topics/server/publicActor";

export default withUnstablePublicApiMiddlewares({
  GET: createUnstablePublicApiRoute({
    name: "Get Unstable Topic Map",
    action: "topics:read",
    querySchema: GetUnstableTopicMapQuery,
    responseSchema: GetUnstableTopicMapResponse,
    fn: (params) => getTopicMap(topicsActor(params), params.query),
  }),
  PATCH: createUnstablePublicApiRoute({
    name: "Update Unstable Topic Map",
    action: "topics:CUD",
    querySchema: TopicMapIdQuery,
    bodySchema: UpdateTopicMapBody,
    responseSchema: GetUnstableTopicMapResponse,
    fn: (params) =>
      updateTopicMap(topicsActor(params), { ...params.body, ...params.query }),
  }),
  DELETE: createUnstablePublicApiRoute({
    name: "Delete Unstable Topic Map",
    action: "topics:CUD",
    querySchema: TopicMapIdQuery,
    bodySchema: DeleteTopicMapBody,
    responseSchema: DeleteTopicMapResponse,
    fn: (params) =>
      deleteTopicMap(topicsActor(params), { ...params.body, ...params.query }),
  }),
});

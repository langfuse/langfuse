import {
  createUnstablePublicApiRoute,
  withUnstablePublicApiMiddlewares,
} from "@/src/features/public-api/server/unstable-public-api-route";
import {
  GetUnstableTopicFacetResponse,
  TopicFacetIdQuery,
} from "@/src/features/public-api/types/unstable-topics";
import { UpdateTopicFacetBody } from "@/src/features/public-api/types/unstable-topic-management";
import {
  getTopicFacet,
  updateTopicFacet,
} from "@/src/features/topics/server/management";
import { topicsActor } from "@/src/features/topics/server/publicActor";

export default withUnstablePublicApiMiddlewares({
  GET: createUnstablePublicApiRoute({
    name: "Get Unstable Topic Facet",
    action: "topics:read",
    querySchema: TopicFacetIdQuery,
    responseSchema: GetUnstableTopicFacetResponse,
    fn: (params) => getTopicFacet(topicsActor(params), params.query),
  }),
  PATCH: createUnstablePublicApiRoute({
    name: "Update Unstable Topic Facet",
    action: "topics:CUD",
    querySchema: TopicFacetIdQuery,
    bodySchema: UpdateTopicFacetBody,
    responseSchema: GetUnstableTopicFacetResponse,
    fn: (params) =>
      updateTopicFacet(topicsActor(params), {
        ...params.body,
        ...params.query,
      }),
  }),
});

import {
  createUnstablePublicApiRoute,
  withUnstablePublicApiMiddlewares,
} from "@/src/features/public-api/server/unstable-public-api-route";
import {
  GetUnstableTopicFacetsQuery,
  GetUnstableTopicFacetsResponse,
  GetUnstableTopicFacetResponse,
} from "@/src/features/public-api/types/unstable-topics";
import { CreateTopicFacetBody } from "@/src/features/public-api/types/unstable-topic-management";
import { createTopicFacet } from "@/src/features/topics/server/management";
import { topicsActor } from "@/src/features/topics/server/publicActor";
import { listPublicTopicFacets } from "@/src/features/topics/server/publicApi";

export default withUnstablePublicApiMiddlewares({
  GET: createUnstablePublicApiRoute({
    name: "List Unstable Topic Facets",
    action: "topics:read",
    querySchema: GetUnstableTopicFacetsQuery,
    responseSchema: GetUnstableTopicFacetsResponse,
    fn: ({ query, auth }) =>
      listPublicTopicFacets({ projectId: auth.scope.projectId, ...query }),
  }),
  POST: createUnstablePublicApiRoute({
    name: "Create Unstable Topic Facet",
    action: "topics:CUD",
    bodySchema: CreateTopicFacetBody,
    responseSchema: GetUnstableTopicFacetResponse,
    successStatusCode: 201,
    fn: (params) => createTopicFacet(topicsActor(params), params.body),
  }),
});

import {
  createUnstablePublicApiRoute,
  withUnstablePublicApiMiddlewares,
} from "@/src/features/public-api/server/unstable-public-api-route";
import { TopicMapIdQuery } from "@/src/features/public-api/types/unstable-topics";
import {
  RefreshTopicMapBody,
  RefreshTopicMapResponse,
} from "@/src/features/public-api/types/unstable-topic-management";
import { refreshTopicMap } from "@/src/features/topics/server/management";
import { topicsActor } from "@/src/features/topics/server/publicActor";

export default withUnstablePublicApiMiddlewares({
  POST: createUnstablePublicApiRoute({
    name: "Refresh Unstable Topic Map",
    action: "topics:CUD",
    querySchema: TopicMapIdQuery,
    bodySchema: RefreshTopicMapBody,
    responseSchema: RefreshTopicMapResponse,
    successStatusCode: 202,
    fn: (params) =>
      refreshTopicMap(topicsActor(params), { ...params.body, ...params.query }),
  }),
});

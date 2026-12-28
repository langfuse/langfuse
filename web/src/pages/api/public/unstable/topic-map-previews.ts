import { toAuditLogResourceRef } from "@langfuse/shared";
import {
  createUnstablePublicApiRoute,
  withUnstablePublicApiMiddlewares,
} from "@/src/features/public-api/server/unstable-public-api-route";
import {
  PreviewTopicMapBody,
  PreviewTopicMapResponse,
} from "@/src/features/public-api/types/unstable-topic-management";
import { previewTopicMap } from "@/src/features/topics/server/management";
import { topicsActor } from "@/src/features/topics/server/publicActor";

export default withUnstablePublicApiMiddlewares({
  POST: createUnstablePublicApiRoute({
    name: "Preview Unstable Topic Map",
    action: "traces:read",
    bodySchema: PreviewTopicMapBody,
    responseSchema: PreviewTopicMapResponse,
    audit: {
      route: "POST /api/public/unstable/topic-map-previews",
      resourceType: "trace",
      action: "list",
      refs: (result) =>
        result.traces.map(({ traceId }) =>
          toAuditLogResourceRef("trace", traceId),
        ),
      resultCount: (result) => result.traces.length,
    },
    fn: (params) => previewTopicMap(topicsActor(params), params.body),
  }),
});

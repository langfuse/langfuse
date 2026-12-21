import {
  PostEventsV1Body,
  PostEventsV1Response,
} from "@/src/features/public-api/types/events";
import { withMiddlewares } from "@/src/features/public-api/server/withMiddlewares";
import { createAuthedProjectAPIRoute } from "@/src/features/public-api/server/createAuthedProjectAPIRoute";
import { LEGACY_WRITES_DEPRECATION } from "@/src/features/public-api/server/deprecations";
import {
  createIngestionAttribution,
  eventTypes,
  logger,
  processEventBatch,
} from "@langfuse/shared/src/server";
import { v4 } from "uuid";

export const config = {
  api: { bodyParser: { sizeLimit: 1_048_576 } }, // 1 MiB
};

export default withMiddlewares({
  POST: createAuthedProjectAPIRoute({
    name: "Create Event",
    action: "traces:create",
    bodySchema: PostEventsV1Body,
    responseSchema: PostEventsV1Response,
    // Writes an observation-create event that lands in the legacy observations
    // ClickHouse table; events_only deployments expect OTel ingestion.
    rejectInEventsOnlyMode: true,
    isLegacyTraceWrite: true,
    deprecation: LEGACY_WRITES_DEPRECATION,
    fn: async ({ body, auth, req, res }) => {
      const event = {
        id: v4(),
        type: eventTypes.OBSERVATION_CREATE,
        timestamp: new Date().toISOString(),
        body: {
          ...body,
          type: "EVENT",
        },
      };
      if (!event.body.id) {
        event.body.id = v4();
      }
      const result = await processEventBatch([event], auth, {
        maxInputBytes: config.api.bodyParser.sizeLimit,
        attribution: createIngestionAttribution({
          headers: req.headers,
          authCheck: auth,
        }),
      });
      if (result.errors.length > 0) {
        const error = result.errors[0];
        res
          .status(error.status)
          .json({ message: error.error ?? error.message });
        return { id: "" }; // dummy return
      }
      if (result.successes.length !== 1) {
        logger.error("Failed to create event", { result });
        throw new Error("Failed to create event");
      }
      return { id: event.body.id };
    },
  }),
});

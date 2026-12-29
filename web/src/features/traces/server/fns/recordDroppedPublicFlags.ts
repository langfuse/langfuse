import { logger, recordIncrement } from "@langfuse/shared/src/server";

/** recordDroppedPublicFlags counts and logs public flags ignored for lack of publish permission. */
export function recordDroppedPublicFlags(params: {
  route: string;
  count: number;
  projectId: string;
  orgId?: string;
}): void {
  if (params.count === 0) return;

  recordIncrement("langfuse.ingestion.public_flag_dropped", params.count, {
    route: params.route,
  });
  logger.info(
    "Ignored public flag on ingested traces: API key lacks objects:publish",
    params,
  );
}

import { ingestionSuspendedError } from "@/src/features/public-api/server/toApiAccessScope";

import type { ServerContext } from "../types";

/** assertMcpIngestionAllowed rejects a write tool call while the org's monthly ingestion cap suspends ingestion. */
export function assertMcpIngestionAllowed(context: ServerContext): void {
  if (!context.ingestionSuspension) return;
  throw ingestionSuspendedError({
    orgId: context.orgId,
    monthlyIngestionLimit: context.ingestionSuspension.monthlyIngestionLimit,
  });
}

import {
  PostTracesV1Body,
  GetTracesV1Query,
  GetTracesV1Response,
  PostTracesV1Response,
  DeleteTracesV1Body,
  DeleteTracesV1Response,
  TRACE_FIELD_GROUPS,
  type TraceFieldGroup,
} from "@/src/features/public-api/types/traces";
import { InvalidRequestError } from "@langfuse/shared";
import {
  LEGACY_PUBLIC_API_OBSERVATIONS_CLICKHOUSE_RESOURCE_ERROR_MESSAGE,
  withMiddlewares,
} from "@/src/features/public-api/server/withMiddlewares";
import { createAuthedProjectAPIRoute } from "@/src/features/public-api/server/createAuthedProjectAPIRoute";
import {
  processEventBatch,
  createIngestionAttribution,
  eventTypes,
  logger,
  traceDeletionProcessor,
  getTracesFromEventsTableForPublicApi,
  getTracesCountFromEventsTableForPublicApi,
} from "@langfuse/shared/src/server";
import { v4 } from "uuid";
import { telemetry } from "@/src/features/telemetry";
import { hasAccess } from "@/src/features/rbac/utils/checkAccess";
import { recordDroppedPublicFlags } from "@/src/features/traces/server/fns/recordDroppedPublicFlags";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import {
  generateTracesForPublicApi,
  getTracesCountForPublicApi,
} from "@/src/features/public-api/server/traces";
import { env } from "@/src/env.mjs";
import { legacyPublicApiRateLimitUpgradePaths } from "@/src/features/public-api/server/rateLimitUpgradePaths";
import {
  LEGACY_WRITES_DEPRECATION,
  TRACES_DEPRECATION,
} from "@/src/features/public-api/server/deprecations";
import { clampToDataAccessDays } from "@/src/features/entitlements/server/hasEntitlementLimit";

export const config = {
  api: { bodyParser: { sizeLimit: 1_048_576 } }, // 1 MiB
};

export default withMiddlewares(
  {
    POST: createAuthedProjectAPIRoute({
      name: "Create Trace (Legacy)",
      action: "traces:create",
      bodySchema: PostTracesV1Body,
      responseSchema: PostTracesV1Response, // Adjust this if you have a specific response schema
      rateLimitResource: "legacy-ingestion",
      // Legacy POST writes a trace-create event that lands in the legacy traces
      // ClickHouse table; events_only deployments expect OTel ingestion.
      rejectInEventsOnlyMode: true,
      isLegacyTraceWrite: true,
      deprecation: LEGACY_WRITES_DEPRECATION,
      fn: async ({ body, auth, ctx, req, res }) => {
        await telemetry();
        const event = {
          id: v4(),
          type: eventTypes.TRACE_CREATE,
          timestamp: new Date().toISOString(),
          body: body,
        };
        if (!event.body.id) {
          event.body.id = v4();
        }
        const { projectId, orgId } = auth.scope;
        if (
          event.body.public &&
          !hasAccess({ ctx, projectId, action: "objects:publish" })
        ) {
          event.body.public = undefined;
          recordDroppedPublicFlags({
            route: "POST /api/public/traces",
            count: 1,
            projectId,
            orgId,
          });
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
          logger.error("Failed to create trace", { result });
          throw new Error("Failed to create trace");
        }
        return { id: event.body.id };
      },
    }),

    GET: createAuthedProjectAPIRoute({
      name: "Get Traces",
      action: "traces:read",
      rateLimitResource: "public-api-legacy",
      querySchema: GetTracesV1Query,
      responseSchema: GetTracesV1Response,
      deprecation: TRACES_DEPRECATION,
      rateLimitUpgradePath: legacyPublicApiRateLimitUpgradePaths.tracesList,
      rejectInEventsOnlyMode: true,
      fn: async ({ query, auth }) => {
        // Api-performance controls.
        // 1. Reject if no date range and rejection is enabled
        if (
          env.LANGFUSE_API_TRACES_REJECT_NO_DATE_RANGE === "true" &&
          !query.fromTimestamp
        ) {
          throw new InvalidRequestError(
            "fromTimestamp is required. Set the fromTimestamp query parameter to filter traces by date.",
          );
        }

        // 2. Apply default date range if configured and no fromTimestamp provided
        const defaultDateRangeDays =
          env.LANGFUSE_API_TRACES_DEFAULT_DATE_RANGE_DAYS;
        let effectiveFromTimestamp = query.fromTimestamp ?? undefined;
        if (!query.fromTimestamp && defaultDateRangeDays) {
          const referenceDateMs = query.toTimestamp
            ? new Date(query.toTimestamp).getTime()
            : Date.now();
          effectiveFromTimestamp = new Date(
            referenceDateMs - defaultDateRangeDays * 24 * 60 * 60 * 1000,
          ).toISOString();
        }

        const dataAccessWindow = clampToDataAccessDays({
          plan: auth.scope.plan,
          fromTimestamp: effectiveFromTimestamp,
        });
        effectiveFromTimestamp =
          dataAccessWindow.effectiveFromTimestamp?.toISOString();

        const advancedFilters = dataAccessWindow.accessFloor
          ? [
              ...(query.filter ?? []),
              {
                column: "timestamp",
                operator: ">=" as const,
                value: dataAccessWindow.effectiveFromTimestamp!,
                type: "datetime" as const,
              },
              ...(query.toTimestamp
                ? [
                    {
                      column: "timestamp",
                      operator: "<" as const,
                      value: new Date(query.toTimestamp),
                      type: "datetime" as const,
                    },
                  ]
                : []),
            ]
          : query.filter;

        // 3. Apply default fields if configured and no fields query param provided
        let effectiveFields = query.fields ?? undefined;
        if (!query.fields && env.LANGFUSE_API_TRACES_DEFAULT_FIELDS) {
          const parsed = env.LANGFUSE_API_TRACES_DEFAULT_FIELDS.split(",")
            .map((f) => f.trim())
            .filter((f): f is TraceFieldGroup =>
              TRACE_FIELD_GROUPS.includes(f as TraceFieldGroup),
            );
          if (parsed.length > 0) {
            effectiveFields = parsed;
          }
        }

        const filterProps = {
          projectId: auth.scope.projectId,
          page: query.page ?? undefined,
          limit: query.limit ?? undefined,
          fields: effectiveFields,
          userId: query.userId ?? undefined,
          name: query.name ?? undefined,
          tags: query.tags ?? undefined,
          environment: query.environment ?? undefined,
          sessionId: query.sessionId ?? undefined,
          version: query.version ?? undefined,
          release: query.release ?? undefined,
          fromTimestamp: effectiveFromTimestamp,
          toTimestamp: query.toTimestamp ?? undefined,
        };

        if (query.useEventsTable) {
          const [items, count] = await Promise.all([
            getTracesFromEventsTableForPublicApi({
              ...filterProps,
              advancedFilters,
              orderBy: query.orderBy ?? null,
            }),
            getTracesCountFromEventsTableForPublicApi({
              ...filterProps,
              advancedFilters,
            }),
          ]);

          return {
            data: items.map((item) => ({
              ...item,
              externalId: null,
            })),
            meta: {
              page: query.page,
              limit: query.limit,
              totalItems: count,
              totalPages: Math.ceil(count / query.limit),
            },
          };
        }

        // Legacy code path using traces table
        const [items, count] = await Promise.all([
          generateTracesForPublicApi({
            props: filterProps,
            advancedFilters,
            orderBy: query.orderBy ?? null,
          }),
          getTracesCountForPublicApi({
            props: filterProps,
            advancedFilters,
          }),
        ]);

        const finalCount = count || 0;
        return {
          data: items.map((item) => ({
            ...item,
            externalId: null,
          })),
          meta: {
            page: query.page,
            limit: query.limit,
            totalItems: finalCount,
            totalPages: Math.ceil(finalCount / query.limit),
          },
        };
      },
    }),

    DELETE: createAuthedProjectAPIRoute({
      name: "Delete Multiple Traces",
      action: "traces:delete",
      bodySchema: DeleteTracesV1Body,
      responseSchema: DeleteTracesV1Response,
      rateLimitResource: "trace-delete",
      fn: async ({ body, auth, ctx }) => {
        const { traceIds } = body;

        await auditLog({
          ctx,
          input: {
            resourceType: "project",
            resourceId: auth.scope.projectId,
            action: "deleteTraces",
            before: { traceIds },
            projectId: auth.scope.projectId,
            orgId: auth.scope.orgId,
          },
        });

        await traceDeletionProcessor(auth.scope.projectId, traceIds, {
          actor: {
            type: "API_KEY",
            apiKeyId: auth.scope.apiKeyId,
            publicKey: auth.scope.publicKey,
          },
        });

        return { message: "Traces deleted successfully" };
      },
    }),
  },
  {
    clickHouseResourceErrorMessage:
      LEGACY_PUBLIC_API_OBSERVATIONS_CLICKHOUSE_RESOURCE_ERROR_MESSAGE,
  },
);

import {
  getObservationsV2FromEventsTableForPublicApi,
  getObservationsV2PageFromEventsTableForPublicApi,
} from "@langfuse/shared/src/server";
import {
  type EventsTableFilterState,
  eventsPredicateSource,
  LangfuseNotFoundError,
  resolvePredicateSourceField,
} from "@langfuse/shared";

import { withMiddlewares } from "@/src/features/public-api/server/withMiddlewares";
import { createAuthedProjectAPIRoute } from "@/src/features/public-api/server/createAuthedProjectAPIRoute";
import { env } from "@/src/env.mjs";

import {
  GetObservationsV2Query,
  GetObservationsV2Response,
  encodeCursor,
} from "@/src/features/public-api/types/observations";
import { clampToDataAccessDays } from "@/src/features/entitlements/server/hasEntitlementLimit";
import { observationRefs } from "@/src/features/audit-logs/server/auditedQuery";
export default withMiddlewares({
  GET: createAuthedProjectAPIRoute({
    name: "Get Observations V2",
    action: "traces:read",
    allowInAppAgentKey: true,
    querySchema: GetObservationsV2Query,
    responseSchema: GetObservationsV2Response,
    audit: {
      route: "GET /api/public/v2/observations",
      resourceType: "observation",
      action: "list",
      refs: (response) => observationRefs(response.data),
      resultCount: (response) => response.data.length,
    },
    fn: async ({ query, auth }) => {
      if (env.LANGFUSE_MIGRATION_V4_ALLOW_PREVIEW_OPT_IN !== "true") {
        throw new LangfuseNotFoundError(
          "The observations v2 API is only available in a Langfuse v4 write mode. Learn more at: https://langfuse.com/docs/v4",
        );
      }

      // Extract field groups and metadata expansion keys
      const fieldGroups = query.fields ?? undefined;
      const expandMetadataKeys = query.expandMetadata ?? undefined;
      // Share links work beyond the data access window, so a read limited to
      // shared traces skips it; every other filter still applies.
      const sharedOnly = sharedTracesOnly(query.filter ?? undefined);
      const dataAccessWindow = sharedOnly
        ? {
            accessFloor: undefined,
            effectiveFromTimestamp: query.fromStartTime
              ? new Date(query.fromStartTime)
              : undefined,
          }
        : clampToDataAccessDays({
            plan: auth.scope.plan,
            fromTimestamp: query.fromStartTime ?? undefined,
          });
      const advancedFilters = dataAccessWindow.accessFloor
        ? [
            ...(query.filter ?? []),
            {
              column: "startTime",
              operator: ">=" as const,
              value: dataAccessWindow.effectiveFromTimestamp!,
              type: "datetime" as const,
            },
            ...(query.toStartTime
              ? [
                  {
                    column: "startTime",
                    operator: "<" as const,
                    value: new Date(query.toStartTime),
                    type: "datetime" as const,
                  },
                ]
              : []),
          ]
        : query.filter;

      const filterProps = {
        projectId: auth.scope.projectId,
        page: 0, // v2 doesn't use page-based pagination
        limit: query.limit,
        traceId: query.traceId ?? undefined,
        userId: query.userId ?? undefined,
        sessionId: query.sessionId ?? undefined,
        level: query.level ?? undefined,
        name: query.name ?? undefined,
        type: query.type ?? undefined,
        environment: query.environment ?? undefined,
        parentObservationId: query.parentObservationId ?? undefined,
        isRootObservation: query.isRootObservation,
        fromStartTime: dataAccessWindow.effectiveFromTimestamp?.toISOString(),
        toStartTime: query.toStartTime ?? undefined,
        version: query.version ?? undefined,
        advancedFilters,
        cursor: query.cursor ?? undefined,
        fields: fieldGroups,
        expandMetadataKeys,
      };

      const { items, cursor } = await getObservationsPage(filterProps);

      // Normalize for the wire format:
      // - empty parent_observation_id -> null (v1 parity)
      // - Decimal price fields -> string (preserves original v2 wire format; v1 emits numbers via .toNumber())
      const transformedItems = items.map((item) => ({
        ...item,
        parentObservationId:
          item.parentObservationId === "" ? null : item.parentObservationId,
        modelId: item.modelId ?? null,
        inputPrice: item.inputPrice?.toString() ?? null,
        outputPrice: item.outputPrice?.toString() ?? null,
        totalPrice: item.totalPrice?.toString() ?? null,
      }));

      return {
        data: transformedItems,
        meta: cursor
          ? {
              cursor: encodeCursor(cursor),
              ...(transformedItems.length === 0 && {
                comment:
                  "This empty page does not indicate completion. Continue requesting pages using meta.cursor.",
              }),
            }
          : {},
      };
    },
  }),
});

/**
 * Whether `filter` keeps the read to traces shared via a public link: a
 * `traceIsPublic` condition that is `= true` or `<> false`. API filters form
 * one conjunction, so that condition scopes every row; `= false` never does.
 */
function sharedTracesOnly(filter: EventsTableFilterState | undefined): boolean {
  return (filter ?? []).some(
    (condition) =>
      condition.type === "boolean" &&
      resolvePredicateSourceField(eventsPredicateSource, condition.column)
        ?.id === "traceIsPublic" &&
      (condition.operator === "=") === condition.value,
  );
}

async function getObservationsPage(
  opts: Parameters<typeof getObservationsV2PageFromEventsTableForPublicApi>[0],
): ReturnType<typeof getObservationsV2PageFromEventsTableForPublicApi> {
  if (env.LANGFUSE_OBSERVATIONS_V2_ADAPTIVE_SCAN_ENABLED === "true") {
    return getObservationsV2PageFromEventsTableForPublicApi(opts);
  }

  const records = await getObservationsV2FromEventsTableForPublicApi(opts);
  const items = records.slice(0, opts.limit);
  const last = items.at(-1);
  const cursor =
    records.length > opts.limit && last
      ? {
          lastStartTimeTo: last.startTime,
          lastTraceId: last.traceId ?? "",
          lastId: last.id,
        }
      : undefined;
  return { items, cursor };
}

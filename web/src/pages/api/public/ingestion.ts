import { cors, runMiddleware } from "@/src/features/public-api/server/cors";
import { type NextApiRequest, type NextApiResponse } from "next";
import { z } from "zod";
import {
  traceException,
  logger,
  getCurrentSpan,
  contextWithLangfuseProps,
  eventTypes,
  markProjectIngestFailure,
  createIngestionAttribution,
  processEventBatch,
  redactLangfuseSecretKeys,
} from "@langfuse/shared/src/server";
import { telemetry } from "@/src/features/telemetry";
import { clickHouseRouteForRequest } from "@/src/features/public-api/server/clickHouseRequestTags";
import {
  jsonSchema,
  MethodNotAllowedError,
  BaseError,
  InternalServerError,
  ForbiddenError,
} from "@langfuse/shared";
import { isPrismaException } from "@/src/utils/exceptions";
import { RateLimitService } from "@/src/features/public-api/server/RateLimitService";
import { setRetryAfterHeader } from "@/src/features/public-api/server/writeError";
import * as opentelemetry from "@opentelemetry/api";
import { env } from "@/src/env.mjs";
import {
  attachDeprecation,
  EVENTS_ONLY_INGESTION_REMEDIATION,
  INGESTION_DEPRECATION,
  LEGACY_INGESTION_ORG_CUTOFF_MESSAGE,
  setDeprecationHeaders,
  V4_CUTOFF_INGESTION_MESSAGE,
} from "@/src/features/public-api/server/deprecations";
import {
  isWebV4CutoffActive,
  recordV4CutoffRejection,
  v4CutoffRejectionBody,
} from "@/src/features/public-api/server/v4Cutoff";
import {
  SDK_NAME_ATTRIBUTE,
  SDK_VERSION_ATTRIBUTE,
  extractSdkAttributes,
} from "@langfuse/shared/instrumentation/bootstrap";
import {
  __dangerouslySkipAuthz,
  enforceAuth,
} from "@/src/features/public-api/server/enforceAuth";
import { hasAccess } from "@/src/features/rbac/utils/checkAccess";
import { type ProjectAction } from "@langfuse/shared/rbac";
import { type AuthorizationContext } from "@/src/features/auth/policy/types";
import {
  isLegacyIngestionScoreOnlyOrg,
  recordLegacyIngestionScoreOnlyRejection,
} from "@/src/features/public-api/server/legacyIngestionScoreOnlyCutoff";

const INGESTION_ROUTE = "POST /api/public/ingestion";

export const config = {
  api: {
    bodyParser: {
      sizeLimit: "4.5mb",
    },
  },
};

/**
 * This handler performs multiple actions to ingest data. It is compatible with the new async workflow, but also
 * supports the old synchronous workflow which processes events in the web container.
 * Overall, the processing of each incoming request happens in three stages
 * 1. Validation
 *   - Check that the user has permissions
 *   - Check whether rate-limits are breached
 *   - Check that the request is well-formed
 * 2. Async Processing
 *   - Upload each event to S3 for long-term storage and as an event cache
 *   - Add the event batch to the queue for async processing
 *   - Fallback to sync processing on errors
 * 3. Sync Processing
 * The last two stages live in a processEventBatch function which is reused for the POST scores endpoint and for
 * legacy event types.
 */
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  let projectIdForIngestFailure: string | undefined;

  try {
    await runMiddleware(req, res, cors);

    // add context of api call to the span
    const currentSpan = getCurrentSpan();

    // Preserve the raw x-langfuse-* attributes consumed by existing ingestion
    // dashboards. The canonical attributes below are shared by all public API
    // routes and intentionally use a bounded SDK name/version vocabulary.
    Object.keys(req.headers).forEach((header) => {
      if (
        header.toLowerCase().startsWith("x-langfuse") ||
        header.toLowerCase().startsWith("x_langfuse")
      ) {
        const value = req.headers[header];
        if (value === undefined) return;
        currentSpan?.setAttributes({
          [`langfuse.header.${header.slice(11).toLowerCase().replaceAll("_", "-")}`]:
            Array.isArray(value)
              ? value.map(redactLangfuseSecretKeys)
              : redactLangfuseSecretKeys(value),
        });
      }
    });

    const { sdkName, sdkVersion } = extractSdkAttributes(req.headers);
    if (sdkName) {
      currentSpan?.setAttribute(SDK_NAME_ATTRIBUTE, sdkName);
    }
    if (sdkVersion) {
      currentSpan?.setAttribute(SDK_VERSION_ATTRIBUTE, sdkVersion);
    }

    if (req.method !== "POST") throw new MethodNotAllowedError();

    // CHECK AUTH FOR ALL EVENTS; each event authorizes its own action below.
    const authResult = await enforceAuth({
      req,
      action: __dangerouslySkipAuthz,
    });
    if (!authResult.success) throw authResult.error;
    const { scope, ctx: authCtx } = authResult;
    // Ingestion keys are project-bound, so an authorized scope carries a projectId; narrow the invariant.
    if (!scope.projectId) {
      throw new InternalServerError("Missing projectId on an authorized scope");
    }
    const projectId = scope.projectId;
    projectIdForIngestFailure = projectId;
    if (scope.isIngestionSuspended) {
      throw new ForbiddenError(
        "Ingestion suspended: Usage threshold exceeded. Please upgrade your plan.",
      );
    }
    const authCheck = { validKey: true as const, scope };

    const ctx = contextWithLangfuseProps({
      headers: req.headers,
      projectId,
      apiKeyId: authCheck.scope.apiKeyId,
      clickhouse: {
        surface: "publicapi",
        route: clickHouseRouteForRequest(req),
      },
    });
    // Execute the rest of the handler within the context. Await so rejections
    // reach the outer catch, which maps BaseErrors (e.g. 503 + Retry-After).
    return await opentelemetry.context.with(ctx, async () => {
      try {
        try {
          const rateLimitCheck =
            await RateLimitService.getInstance().rateLimitRequest(
              authCheck.scope,
              "ingestion",
            );

          if (rateLimitCheck?.isRateLimited()) {
            return rateLimitCheck.sendRestResponseIfLimited(res);
          }
        } catch (e) {
          // If rate-limiter returns an error, we log it and continue processing.
          // This allows us to fail open instead of reject requests.
          logger.error("Error while rate limiting", e);
        }

        const batchType = z.object({
          batch: z.array(z.unknown()),
          metadata: jsonSchema.nullish(),
        });

        const parsedSchema = batchType.safeParse(req.body);

        if (!parsedSchema.success) {
          logger.info("Invalid request data", parsedSchema.error);
          return res.status(400).json({
            message: "Invalid request data",
            errors: parsedSchema.error.issues.map((issue) => issue.message),
          });
        }

        await telemetry();

        // V4 events_only mode: refuse every non-score event because trace and
        // observation writes target legacy ClickHouse tables this deployment
        // no longer reads. Organizations created at or after the cutoff get the
        // same allow-list. SDK logs are refused too. Reject per-event so a
        // mixed batch still processes its score events.
        const isEventsOnlyMode =
          env.LANGFUSE_MIGRATION_V4_WRITE_MODE === "events_only";
        const scoreOnlyReason = scoreOnlyReasonFor(
          isEventsOnlyMode,
          isWebV4CutoffActive("ingestion", projectId),
          scope.organizationCreatedAt,
        );
        const { batchForProcessing, rejectedErrors } = filterBatchForEventsOnly(
          parsedSchema.data.batch,
          scoreOnlyReason,
        );
        if (scoreOnlyReason === "v4_cutoff" && rejectedErrors.length > 0) {
          recordV4CutoffRejection({
            surface: "ingestion",
            route: INGESTION_ROUTE,
            orgId: scope.orgId,
            projectId,
            headers: req.headers,
          });
          // Nothing left to store: refuse the whole request before upload and queueing.
          if (batchForProcessing.length === 0) {
            setDeprecationHeaders(res, INGESTION_DEPRECATION);
            return res.status(410).json(
              attachDeprecation(
                {
                  ...v4CutoffRejectionBody(
                    INGESTION_ROUTE,
                    INGESTION_DEPRECATION,
                  ),
                  message: `${INGESTION_ROUTE} no longer accepts trace and observation events. ${V4_CUTOFF_INGESTION_MESSAGE}`,
                },
                INGESTION_DEPRECATION,
              ),
            );
          }
        }
        if (scoreOnlyReason === "org_cutoff") {
          recordLegacyIngestionScoreOnlyRejection({
            route: INGESTION_ROUTE,
            count: rejectedErrors.length,
            orgId: scope.orgId,
            projectId,
          });
        }

        const attribution = createIngestionAttribution({
          headers: req.headers,
          authCheck,
        });

        if (isEventsOnlyMode && rejectedErrors.length > 0) {
          logger.warn(
            `Rejected ${rejectedErrors.length} event(s) from the legacy /api/public/ingestion endpoint for project ${projectId} because this Langfuse v4 deployment runs in events_only mode. These events were not stored. ${EVENTS_ONLY_INGESTION_REMEDIATION}`,
            {
              sdkName: attribution.ingestionSdkName,
              sdkVersion: attribution.ingestionSdkVersion,
            },
          );
        }

        const authorized = authorizeIngestionBatch(
          batchForProcessing,
          authCtx,
          projectId,
        );

        const result = await processEventBatch(
          authorized.batchForProcessing,
          authCheck,
          { attribution },
        );
        result.errors = [
          ...result.errors,
          ...rejectedErrors,
          ...authorized.rejectedErrors,
        ];

        // Cloud-only: a 207 with every event 201 is how agents conclude the
        // legacy write path is healthy. Stamp when the original batch asked
        // to write a trace or observation, including events_only rejections.
        const deprecation =
          env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION &&
          batchContainsTraceOrObservationEvent(parsedSchema.data.batch)
            ? INGESTION_DEPRECATION
            : undefined;

        if (deprecation) setDeprecationHeaders(res, deprecation);
        return res.status(207).json(attachDeprecation(result, deprecation));
      } catch (error) {
        if (!(error instanceof BaseError && error.isUserError())) {
          markProjectIngestFailure(projectId, {
            source: "public_ingestion_api",
            reason: "api_internal_error",
          });
        }
        throw error;
      }
    });
  } catch (error: unknown) {
    if (error instanceof BaseError) {
      if (!error.isUserError()) {
        logger.error(error);
        traceException(error);
        if (projectIdForIngestFailure) {
          markProjectIngestFailure(projectIdForIngestFailure, {
            source: "public_ingestion_api",
            reason: "api_internal_error",
          });
        }
      }

      setRetryAfterHeader(res, error);
      return res.status(error.httpCode).json({
        error: error.name,
        message: error.message,
      });
    }

    if (error instanceof z.ZodError) {
      logger.error(`Zod exception`, error.issues);
      return res.status(400).json({
        message: "Invalid request data",
        error: error.issues,
      });
    }

    logger.error("error_handling_ingestion_event", error);
    traceException(error);

    if (projectIdForIngestFailure) {
      markProjectIngestFailure(projectIdForIngestFailure, {
        source: "public_ingestion_api",
        reason: "api_internal_error",
      });
    }

    if (isPrismaException(error)) {
      return res.status(500).json({
        error: "Internal Server Error",
      });
    }

    const errorMessage =
      error instanceof Error ? error.message : "An unknown error occurred";
    res.status(500).json({
      message: "Invalid request data",
      errors: [errorMessage],
    });
  }
}

// Scores keep their own ClickHouse table and are the only event type accepted
// by this endpoint in V4 events_only mode and for cutoff organizations.
const EVENTS_ONLY_ALLOWED_TYPES = new Set<string>([eventTypes.SCORE_CREATE]);

const TRACE_OR_OBSERVATION_EVENT_TYPES = new Set<string>(
  Object.values(eventTypes).filter(
    (type) =>
      type !== eventTypes.SCORE_CREATE &&
      type !== eventTypes.SDK_LOG &&
      type !== eventTypes.DATASET_RUN_ITEM_CREATE,
  ),
);

/** ScoreOnlyReason is why this request may only ingest scores; it picks the rejection text. */
type ScoreOnlyReason = "events_only" | "org_cutoff" | "v4_cutoff";

const SCORE_ONLY_REJECTION: Record<ScoreOnlyReason, string> = {
  events_only: `is not accepted by /api/public/ingestion when LANGFUSE_MIGRATION_V4_WRITE_MODE is events_only. This endpoint only accepts score events. ${EVENTS_ONLY_INGESTION_REMEDIATION}`,
  org_cutoff: `is not accepted. ${LEGACY_INGESTION_ORG_CUTOFF_MESSAGE}`,
  v4_cutoff: `is not accepted. ${V4_CUTOFF_INGESTION_MESSAGE}`,
};

function scoreOnlyReasonFor(
  isEventsOnlyMode: boolean,
  isV4Cutoff: boolean,
  organizationCreatedAt: string | null | undefined,
): ScoreOnlyReason | null {
  if (isEventsOnlyMode) return "events_only";
  if (isV4Cutoff) return "v4_cutoff";
  if (isLegacyIngestionScoreOnlyOrg(organizationCreatedAt)) return "org_cutoff";
  return null;
}

export function filterBatchForEventsOnly(
  batch: unknown[],
  scoreOnlyReason: ScoreOnlyReason | null,
): IngestionBatchFilter {
  if (!scoreOnlyReason) {
    return { batchForProcessing: batch, rejectedErrors: [] };
  }

  const batchForProcessing: unknown[] = [];
  const rejectedErrors: IngestionEventRejection[] = [];

  for (const event of batch) {
    const eventObj =
      typeof event === "object" && event !== null
        ? (event as { id?: unknown; type?: unknown })
        : null;
    const type =
      eventObj && typeof eventObj.type === "string" ? eventObj.type : null;
    const id =
      eventObj && typeof eventObj.id === "string" ? eventObj.id : "unknown";

    if (type && EVENTS_ONLY_ALLOWED_TYPES.has(type)) {
      batchForProcessing.push(event);
    } else {
      rejectedErrors.push({
        id,
        status: scoreOnlyReason === "v4_cutoff" ? 410 : 400,
        message: "Event type not accepted",
        error: `Event type "${type ?? "unknown"}" ${SCORE_ONLY_REJECTION[scoreOnlyReason]}`,
      });
    }
  }

  return { batchForProcessing, rejectedErrors };
}

/** authorizeIngestionBatch filters out unauthorized events from the batch; every event targets the same project, so each distinct action is authorized once. */
function authorizeIngestionBatch(
  batch: unknown[],
  ctx: AuthorizationContext,
  projectId: string,
): IngestionBatchFilter {
  const batchForProcessing: unknown[] = [];
  const rejectedErrors: IngestionEventRejection[] = [];
  const allowed = new Map<IngestionAction, boolean>();
  for (const event of batch) {
    const action = ingestionActionForEventType(eventTypeOf(event));
    if (!allowed.has(action)) {
      allowed.set(action, isIngestionActionAllowed(ctx, action, projectId));
    }
    if (!allowed.get(action)) {
      rejectedErrors.push({
        id: idOf(event),
        status: 401,
        message: "Authentication error",
        error: "Access Scope Denied",
      });
      continue;
    }
    batchForProcessing.push(event);
  }
  return { batchForProcessing, rejectedErrors };
}

/** isIngestionActionAllowed checks an event's action against the context; SDK logs skip authz. */
function isIngestionActionAllowed(
  ctx: AuthorizationContext,
  action: IngestionAction,
  projectId: string,
): boolean {
  if (action === __dangerouslySkipAuthz) return true;
  return hasAccess({ ctx, action, projectId });
}

/** ingestionActionForEventType maps an event type to the project action its write asserts; SDK logs skip authz. */
function ingestionActionForEventType(type: string | null): IngestionAction {
  if (type === eventTypes.SDK_LOG) return __dangerouslySkipAuthz;
  if (type === eventTypes.SCORE_CREATE) return "scores:save";
  return "traces:create";
}

/** idOf reads an event's `id`, defaulting to `unknown` for a malformed event. */
function idOf(event: unknown): string {
  return typeof event === "object" &&
    event !== null &&
    "id" in event &&
    typeof (event as { id: unknown }).id === "string"
    ? (event as { id: string }).id
    : "unknown";
}

function eventTypeOf(event: unknown): string | null {
  if (typeof event !== "object" || event === null) {
    return null;
  }
  const type = (event as { type?: unknown }).type;
  return typeof type === "string" ? type : null;
}

function batchContainsTraceOrObservationEvent(batch: unknown[]): boolean {
  return batch.some((event) => {
    const type = eventTypeOf(event);
    return type !== null && TRACE_OR_OBSERVATION_EVENT_TYPES.has(type);
  });
}

/** IngestionEventRejection is one event dropped from a batch, rendered in the 207 result's errors. */
type IngestionEventRejection = {
  id: string;
  status: number;
  message: string;
  error: string;
};

/** IngestionBatchFilter is a batch split into the events to process and the events rejected. */
type IngestionBatchFilter = {
  batchForProcessing: unknown[];
  rejectedErrors: IngestionEventRejection[];
};

/** IngestionAction is the project action an ingestion event's write asserts, or the SDK-log skip. */
type IngestionAction = ProjectAction | typeof __dangerouslySkipAuthz;

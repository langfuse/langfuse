/* eslint-disable no-nested-ternary, @typescript-eslint/no-use-before-define */
/**
 * YOU PROBABLY DON'T NEED TO EDIT THIS FILE, UNLESS:
 * 1. You want to modify request context (see Part 1).
 * 2. You want to create a new middleware or type of procedure (see Part 3).
 *
 * TL;DR - This is where all the tRPC server stuff is created and plugged in. The pieces you will
 * need to use are documented accordingly near the end.
 */

/**
 * 1. CONTEXT
 *
 * This section defines the "contexts" that are available in the backend API.
 *
 * These allow you to access things when processing a request, like the database, the session, etc.
 */
import { type CreateNextContextOptions } from "@trpc/server/adapters/next";
import { type Session } from "next-auth";
import { getServerAuthSession } from "@/src/server/auth";
import { prisma } from "@langfuse/shared/src/db";
import * as z from "zod";
import * as opentelemetry from "@opentelemetry/api";
import { type IncomingHttpHeaders } from "node:http";
import {
  createScrubbedError,
  deserializeTRPCInput,
  getTRPCErrorCodeFromHTTPStatusCode,
  isSignInRequiredError,
  signInRequiredError,
} from "@/src/server/utils/trpc-utils";
import { withAuthorizationContext } from "@/src/features/context/withAuthorizationContext";
import { adminContext } from "@/src/features/auth/policy/contextResolver";
type CreateContextOptions = {
  session: Session | null;
  headers: IncomingHttpHeaders;
  requestSpan?: opentelemetry.Span;
};

/**
 * This helper generates the "internals" for a tRPC context. If you need to use it, you can export
 * it from here.
 *
 * Examples of things you may need it for:
 * - testing, so we don't have to mock Next.js' req/res
 * - tRPC's `createSSGHelpers`, where we don't have req/res
 *
 * @see https://create.t3.gg/en/usage/trpc#-serverapitrpcts
 * @internal
 */
export const createInnerTRPCContext = (opts: CreateContextOptions) => {
  return {
    session: opts.session,
    headers: opts.headers,
    requestSpan: opts.requestSpan,
    prisma,
  };
};

/**
 * This is the actual context you will use in your router. It will be used to process every request
 * that goes through your tRPC endpoint.
 *
 * @see https://trpc.io/docs/context
 */
export const createTRPCContext = async (opts: CreateNextContextOptions) => {
  const { req, res } = opts;

  // Get the session from the server using the getServerSession wrapper function
  const session = await getServerAuthSession({ req, res });

  // Get the headers from the request
  const headers = req.headers;

  addUserToSpan({
    userId: session?.user?.id,
  });

  return createInnerTRPCContext({
    session,
    headers,
    // http.server span; procedure middlewares run inside the child "TRPC" span.
    // Batched calls may target different projects, so they tag their own span.
    requestSpan:
      req.query.batch === "1" ? undefined : opentelemetry.trace.getActiveSpan(),
  });
};

/**
 * 2. INITIALIZATION
 *
 * This is where the tRPC API is initialized, connecting the context and transformer. We also parse
 * ZodErrors so that you get typesafety on the frontend if your procedure fails due to validation
 * errors on the backend.
 */
import { initTRPC, TRPCError } from "@trpc/server";
import { getHTTPStatusCodeFromError } from "@trpc/server/http";
import superjson from "superjson";
import { ZodError } from "zod";
import { setUpSuperjson } from "@/src/utils/superjson";
import {
  getTraceById,
  getTraceByIdFromEventsTable,
  logger,
  addUserToSpan,
  contextWithLangfuseProps,
  ClickHouseResourceError,
  getActiveTraceId,
  isStorableTraceSessionId,
} from "@langfuse/shared/src/server";

import {
  recordRefusedRead,
  type TrpcMeta,
} from "@/src/features/audit-logs/server/auditedQuery";
import { AdminApiAuthService } from "@/src/ee/features/admin-api/server/adminApiAuth";
import { isPublicSharingDisabledForProject } from "@/src/ee/features/public-sharing/server/publicSharing";
import { env } from "@/src/env.mjs";
import { isBaseError, parseIO } from "@langfuse/shared";
import { recordBackendActivity } from "@/src/features/posthog-analytics/server/backendActivity";

setUpSuperjson();

const isLangfuseCloud = Boolean(env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION);

// Off by default: the error type (memory, result size, timeout) is only sent
// to the browser when the operator opts in, e.g. on a self-hosted instance
// where the users also run ClickHouse.
const exposeClickHouseErrorType = () =>
  env.LANGFUSE_SHOW_DETAILED_CLICKHOUSE_ERRORS === "true";

const CLICKHOUSE_MEMORY_ERROR_MESSAGE = [
  "ClickHouse ran out of memory while running this query.",
  "Please narrow your request by adding more specific filters (e.g., a shorter date range).",
].join(" ");

const getClickHouseResourceErrorMessage = (error: ClickHouseResourceError) =>
  exposeClickHouseErrorType() &&
  (error.errorType === "MEMORY_LIMIT" || error.errorType === "OVERCOMMIT")
    ? CLICKHOUSE_MEMORY_ERROR_MESSAGE
    : error.adviceMessage;

const trpcBuilder = initTRPC
  .context<typeof createTRPCContext>()
  .meta<TrpcMeta>();

const t = trpcBuilder.create({
  transformer: {
    input: {
      serialize: superjson.serialize,
      deserialize: deserializeTRPCInput,
    },
    output: superjson,
  },
  errorFormatter({ shape, error }) {
    return {
      ...shape,
      data: {
        ...shape.data,
        // OTEL trace id of the failing request, for frontend/support correlation
        // with Datadog. Absent when OTEL is not running or the trace was not
        // sampled (an unsampled id never reaches the tracing backend). The
        // HTTP handler also sends this id as `x-dd-trace-id` so a response
        // whose body is not JSON can still be correlated.
        traceId: getActiveTraceId(),
        zodError:
          error.cause instanceof ZodError ? z.flattenError(error.cause) : null,
        errorName:
          error.cause instanceof ClickHouseResourceError
            ? "ClickHouseResourceError"
            : null,
        ...(error.cause instanceof ClickHouseResourceError &&
        exposeClickHouseErrorType()
          ? { clickhouseErrorType: error.cause.errorType }
          : {}),
        // do not expose stack traces for CH errors as they may contain sensitive info
        stack:
          error.cause instanceof ClickHouseResourceError
            ? null
            : shape.data.stack,
      },
    };
  },
});

/**
 * 3. ROUTER & PROCEDURE (THE IMPORTANT BIT)
 *
 * These are the pieces you use to build your tRPC API. You should import these a lot in the
 * "/src/server/api/routers" directory.
 */

/**
 * This is how you create new routers and sub-routers in your tRPC API.
 *
 * @see https://trpc.io/docs/router
 */
export const createTRPCRouter = t.router;

const resolveError = (error: TRPCError) => {
  if (isBaseError(error.cause)) {
    return {
      code: getTRPCErrorCodeFromHTTPStatusCode(error.cause.httpCode),
      httpStatus: error.cause.httpCode,
    };
  }
  return { code: error.code, httpStatus: getHTTPStatusCodeFromError(error) };
};

const logErrorByStatus = ({
  errorCode,
  httpStatus,
  error,
}: {
  errorCode: TRPCError["code"];
  httpStatus: number;
  error: TRPCError;
}) => {
  if (isSignInRequiredError(error)) {
    logger.debug(`middleware intercepted error with code ${errorCode}`, {
      error,
    });
  } else if (errorCode === "NOT_FOUND" || errorCode === "UNAUTHORIZED") {
    logger.info(`middleware intercepted error with code ${errorCode}`, {
      error,
    });
  } else if (httpStatus >= 400 && httpStatus < 500) {
    logger.warn(`middleware intercepted error with code ${errorCode}`, {
      error,
    });
  } else {
    logger.error(`middleware intercepted error with code ${errorCode}`, {
      error,
    });
  }
};

// global error handling
const withErrorHandling = t.middleware(async ({ ctx, next }) => {
  const res = await next({ ctx }); // pass the context to the next middleware

  if (!res.ok) {
    if (res.error.cause instanceof ClickHouseResourceError) {
      // Surface ClickHouse errors using an advice message
      // which is supposed to provide a bit of guidance to the user.
      logger.warn("ClickHouse resource limit exceeded", {
        errorType: res.error.cause.errorType,
        message: res.error.cause.message,
        tags: res.error.cause.tags,
      });
      res.error = new TRPCError({
        code: "UNPROCESSABLE_CONTENT",
        message: getClickHouseResourceErrorMessage(res.error.cause),
        // Keep the original error, it will be removed by `errorFormatter`
        cause: res.error.cause,
      });
    } else {
      // Throw a new TRPC error with:
      // - The same error code as the original error
      // - Either the original error message OR "Internal error" if it's a 5xx error
      // SERVICE_UNAVAILABLE is an intentional retryable outage (still logged
      // and captured). Keep its message so the client is not told this is an
      // unknown internal error. Other 5xx stay scrubbed.
      const { code, httpStatus } = resolveError(res.error);
      const isSafeToExpose =
        (httpStatus >= 400 && httpStatus < 500) ||
        code === "SERVICE_UNAVAILABLE";
      const errorMessage = isLangfuseCloud
        ? "We have been notified and are working on it."
        : "Please check error logs in your self-hosted deployment.";

      logErrorByStatus({ errorCode: code, httpStatus, error: res.error });
      if (isSafeToExpose) {
        res.error = new TRPCError({
          code,
          cause: null, // do not expose stack traces
          message: res.error.message,
        });
      } else {
        res.error = createScrubbedError({
          code,
          message: "Internal error. " + errorMessage,
          original: res.error.cause ?? res.error,
        });
      }
    }
  }

  return res;
});

// Records refused calls to audited queries (`auditedQuery`) as access
// events. Runs outside the access checks so it sees their refusals; reads that
// pass are recorded by the query itself.
const withAccessAuditLog = t.middleware(async (opts) => {
  const res = await opts.next();
  const accessAudit = opts.meta?.accessAudit;
  if (res.ok || !accessAudit) return res;

  await recordRefusedRead({
    path: opts.path,
    ctx: opts.ctx,
    meta: accessAudit,
    getRawInput: opts.getRawInput,
    code: resolveError(res.error).code,
  });
  return res;
});

// otel setup with proper context propagation
const withOtelInstrumentation = t.middleware(async (opts) => {
  // In tRPC v11, input is lazy-loaded and must be accessed via getRawInput()
  const actualInput = await opts.getRawInput();

  const baggageCtx = contextWithLangfuseProps({
    headers: opts.ctx.headers,
    userId: opts.ctx.session?.user?.id,
    projectId: (actualInput as Record<string, string>)?.projectId,
    clickhouse: {
      surface: "trpc",
      route: opts.path,
    },
  });

  // Execute the next middleware/procedure with our context
  return opentelemetry.context.with(baggageCtx, () => opts.next());
});

const trpcTracer = opentelemetry.trace.getTracer("langfuse-trpc");

/**
 * Opens one span per procedure call. It records only `path`, `type` and `ok`:
 * procedure inputs and results can carry secrets and must never reach spans.
 */
const withProcedureSpan = t.middleware(({ path, type, next }) =>
  trpcTracer.startActiveSpan(`TRPC ${type}`, async (span) => {
    try {
      const result = await next();
      span.setAttributes({ path, type, ok: result.ok });
      return result;
    } finally {
      span.end();
    }
  }),
);

const withOtelTracingProcedure = t.procedure
  .use(withOtelInstrumentation)
  .use(withProcedureSpan);

/**
 * Public (unauthenticated) procedure
 *
 * This is the base piece you use to build new queries and mutations on your tRPC API. It does not
 * guarantee that a user querying is authorized, but you can still access user session data if they
 * are logged in.
 */

export const publicProcedure = withOtelTracingProcedure.use(withErrorHandling);

/**
 * Public procedure for secret-bearing inputs such as passwords and OTPs.
 * Unlike `publicProcedure`, its input and result are not collected in traces.
 */
export const publicProcedureWithoutTracing = t.procedure.use(withErrorHandling);

/** Reusable middleware that enforces users are logged in before running the procedure. */
const enforceUserIsAuthed = t.middleware(({ ctx, next }) => {
  if (!ctx.session || !ctx.session.user || !ctx.session.principal) {
    throw signInRequiredError();
  }
  return next({
    ctx: withAuthorizationContext(
      {
        // infers the `session` as non-nullable
        session: {
          ...ctx.session,
          user: ctx.session.user,
          principal: ctx.session.principal,
        },
      },
      ctx.session,
    ),
  });
});

/**
 * Protected (authenticated) procedure
 *
 * If you want a query or mutation to ONLY be accessible to logged in users, use this. It verifies
 * the session is valid and guarantees `ctx.session.user` is not null.
 *
 * @see https://trpc.io/docs/procedures
 */
export const authenticatedProcedure = withOtelTracingProcedure
  .use(withErrorHandling)
  .use(enforceUserIsAuthed);

/** @internal */
export const protectedProcedureWithoutTracing = t.procedure
  .use(withErrorHandling)
  .use(enforceUserIsAuthed);

const inputProjectSchema = z.object({
  projectId: z.string(),
});

const trackPosthogActivity = (
  activity: Parameters<typeof recordBackendActivity>[0],
) => {
  recordBackendActivity(activity).catch((error) => {
    logger.warn("Failed to track PostHog activity", { error });
  });
};

/**
 * Protected (authenticated) procedure with project role
 */

const enforceUserIsAuthedAndProjectMember = (
  nonMemberCode: "UNAUTHORIZED" | "FORBIDDEN",
) =>
  t.middleware(async (opts) => {
    const { ctx, next } = opts;
    if (!ctx.session || !ctx.session.user || !ctx.session.principal) {
      throw signInRequiredError();
    }

    const actualInput = await opts.getRawInput();
    const parsedInput = inputProjectSchema.safeParse(actualInput);
    if (!parsedInput.success)
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Invalid input, projectId is required",
      });

    // check that the user is a member of this project
    const projectId = parsedInput.data.projectId;
    const sessionProject = ctx.session.user.organizations
      .flatMap((org) =>
        org.projects.map((project) => ({ ...project, organization: org })),
      )
      .find((project) => project.id === projectId);

    if (!sessionProject) {
      // not a member
      logger.warn(`User is not a member of this project with id ${projectId}`);
      throw new TRPCError({
        code: nonMemberCode,
        message: "User is not a member of this project",
      });
    }

    trackPosthogActivity({
      userId: ctx.session.user.id,
      organizationId: sessionProject.organization.id,
      projectId,
    });
    addUserToSpan(
      {
        projectId,
        orgId: sessionProject.organization.id,
        plan: sessionProject.organization.plan,
      },
      ctx.requestSpan,
    );

    return next({
      ctx: withAuthorizationContext(
        {
          // infers the `session` as non-nullable
          session: {
            ...ctx.session,
            user: ctx.session.user,
            principal: ctx.session.principal,
            orgId: sessionProject.organization.id,
            projectId: projectId,
          },
        },
        ctx.session,
      ),
    });
  });

export const protectedProjectProcedure = withOtelTracingProcedure
  .use(withErrorHandling)
  .use(withAccessAuditLog)
  .use(enforceUserIsAuthedAndProjectMember("UNAUTHORIZED"));

/** requireV4Writes rejects calls from deployments without v4 event tables */
export const requireV4Writes = t.middleware(({ next }) => {
  if (env.LANGFUSE_MIGRATION_V4_WRITE_MODE === "legacy") {
    throw new TRPCError({ code: "NOT_FOUND", message: "Not found" });
  }
  return next();
});

export const protectedProjectProcedureWithoutTracing = t.procedure
  .use(withErrorHandling)
  .use(withAccessAuditLog)
  .use(enforceUserIsAuthedAndProjectMember("UNAUTHORIZED"));

/** Project access for endpoints that distinguish unauthenticated users from non-members. */
export const protectedProjectProcedureWithForbiddenNonMember = t.procedure
  .use(withErrorHandling)
  .use(withAccessAuditLog)
  .use(enforceUserIsAuthedAndProjectMember("FORBIDDEN"));

const inputOrganizationSchema = z.object({
  orgId: z.string(),
});

const enforceIsAuthedAndOrgMember = t.middleware(async (opts) => {
  const { ctx, next } = opts;
  if (!ctx.session || !ctx.session.user || !ctx.session.principal) {
    throw signInRequiredError();
  }

  const actualInput = await opts.getRawInput();
  const result = inputOrganizationSchema.safeParse(actualInput);
  if (!result.success) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Invalid input, orgId is required",
    });
  }

  const orgId = result.data.orgId;
  const sessionOrg = ctx.session.user.organizations.find(
    (org) => org.id === orgId,
  );

  if (!sessionOrg) {
    logger.error(`User ${ctx.session.user.id} is not a member of org ${orgId}`);
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message: "User is not a member of this organization",
    });
  }

  trackPosthogActivity({
    userId: ctx.session.user.id,
    organizationId: orgId,
  });

  return next({
    ctx: withAuthorizationContext(
      {
        session: {
          ...ctx.session,
          user: ctx.session.user,
          principal: ctx.session.principal,
          orgId: orgId,
        },
      },
      ctx.session,
    ),
  });
});

export const protectedOrganizationProcedure = withOtelTracingProcedure
  .use(withErrorHandling)
  .use(enforceIsAuthedAndOrgMember);

export const protectedOrganizationProcedureWithoutTracing = t.procedure
  .use(withErrorHandling)
  .use(enforceIsAuthedAndOrgMember);

/*
 * Protect trace-level getter routes.
 * - Users need to be member of the project to access the trace.
 * - Alternatively, the trace needs to be public.
 * - Without a traceId, falls back to the project-membership check (trace: null).
 */

const inputTraceSchema = z.object({
  traceId: z.string().optional(),
  projectId: z.string(),
  timestamp: z.date().nullish(),
  fromTimestamp: z.date().nullish(),
  minStartTime: z.coerce.date().nullish().catch(undefined),
  truncated: z.boolean().default(false),
  verbosity: z.enum(["compact", "truncated", "full"]).default("full"),
});

const enforceTraceAccess = (readSource: "v3" | "v4") =>
  t.middleware(async (opts) => {
    const { ctx, next } = opts;
    const actualInput = await opts.getRawInput();
    const result = inputTraceSchema.safeParse(actualInput);

    if (!result.success) {
      logger.error("Invalid input when parsing request body", result.error);
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `Invalid input, ${result.error.message}`,
      });
    }

    const traceId = result.data.traceId;
    const projectId = result.data.projectId;
    const timestamp = result.data.timestamp;
    const fromTimestamp = result.data.fromTimestamp;
    const minStartTime = result.data.minStartTime;
    const verbosity = result.data.verbosity;
    const isEventsOnly = env.LANGFUSE_MIGRATION_V4_WRITE_MODE === "events_only";

    const useEventsTraceSource =
      readSource === "v4" && env.LANGFUSE_MIGRATION_V4_WRITE_MODE !== "legacy";

    let clickhouseTrace = traceId
      ? useEventsTraceSource
        ? await getTraceByIdFromEventsTable({
            traceId,
            projectId,
            fromTimestamp:
              fromTimestamp ?? timestamp ?? minStartTime ?? undefined,
            excludeInputOutput: true,
            excludeMetadata: true,
            renderingProps: {
              truncated: true,
              shouldJsonParse: false,
            },
          })
        : // eslint-disable-next-line @typescript-eslint/no-deprecated
          await getTraceById({
            traceId,
            projectId,
            timestamp: isEventsOnly ? undefined : (timestamp ?? undefined),
            fromTimestamp:
              fromTimestamp ??
              (isEventsOnly ? timestamp : undefined) ??
              undefined,
            renderingProps: {
              truncated: verbosity === "truncated",
              shouldJsonParse: false, // we do not want to parse the input/output for tRPC
            },
          })
      : null;

    // In dual write mode the lookup above reads the legacy traces table, but
    // internally produced traces (e.g. code-eval execution traces) were written
    // to the events tables only — fall back so trace-level auth does not 404 on
    // a trace the events-backed views can render (LFE-10884). The timestamp can
    // identify a clicked observation, so use it as a bounded lookup anchor rather
    // than as the synthesized trace timestamp (LFE-10947).
    if (
      traceId &&
      !clickhouseTrace &&
      readSource === "v3" &&
      env.LANGFUSE_MIGRATION_V4_WRITE_MODE === "dual"
    ) {
      clickhouseTrace = await getTraceByIdFromEventsTable({
        traceId,
        projectId,
        fromTimestamp: fromTimestamp ?? timestamp ?? undefined,
        renderingProps: {
          truncated: verbosity === "truncated",
          shouldJsonParse: false,
        },
      });
    }

    if (traceId && !clickhouseTrace) {
      logger.error(
        `Trace with id ${traceId} not found for project ${projectId}`,
      );
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Trace not found",
      });
    }

    const trace = clickhouseTrace
      ? {
          ...clickhouseTrace,
          input: parseIO(clickhouseTrace.input, verbosity),
          output: parseIO(clickhouseTrace.output, verbosity),
        }
      : null;

    const sessionProject = ctx.session?.user?.organizations
      .flatMap((org) =>
        org.projects.map((project) => ({ ...project, organization: org })),
      )
      .find(({ id }) => id === projectId);

    const traceSession =
      !!trace?.sessionId && isStorableTraceSessionId(trace.sessionId)
        ? await ctx.prisma.traceSession.findFirst({
            where: {
              id: trace.sessionId,
              projectId,
            },
            select: {
              public: true,
            },
          })
        : null;

    const isSessionPublic = traceSession?.public === true;
    const hasPublicAccess =
      !sessionProject &&
      (trace?.public === true || isSessionPublic) &&
      !(await isPublicSharingDisabledForProject({
        prisma: ctx.prisma,
        projectId,
      }));

    if (!sessionProject && !hasPublicAccess) {
      logger.error(
        `User ${ctx.session?.user?.id} is not a member of project ${projectId}`,
      );
      throw new TRPCError({
        code: "UNAUTHORIZED",
        message:
          "User is not a member of this project and this trace is not public",
      });
    }

    addUserToSpan({ projectId }, ctx.requestSpan);

    return next({
      ctx: {
        trace, // pass the trace to the next middleware so we do not need to fetch it again
      },
    });
  });

export const protectedGetTraceProcedure = withOtelTracingProcedure
  .use(withErrorHandling)
  .use(withAccessAuditLog)
  .use(enforceTraceAccess("v3"));

export const protectedGetEventsTraceProcedure = withOtelTracingProcedure
  .use(withErrorHandling)
  .use(withAccessAuditLog)
  .use(enforceTraceAccess("v4"));

/*
 * Protect session-level getter routes.
 * - Users need to be member of the project to access the trace.
 * - Alternatively, the trace needs to be public.
 */

const inputSessionSchema = z.object({
  sessionId: z.string().min(1),
  projectId: z.string(),
});

const enforceSessionAccess = t.middleware(async (opts) => {
  const { ctx, next } = opts;
  const actualInput = await opts.getRawInput();
  const result = inputSessionSchema.safeParse(actualInput);
  if (!result.success)
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Invalid input, sessionId is required",
    });

  const { sessionId, projectId } = result.data;

  // trace_sessions should be a sparse metadata side-table: a row only exists once a
  // session has been bookmarked or published.
  // If it's not marked as public, we fallback to the usual user-based project access check.
  const session = isStorableTraceSessionId(sessionId)
    ? await ctx.prisma.traceSession.findFirst({
        where: {
          id: sessionId,
          projectId,
        },
        select: {
          public: true,
        },
      })
    : null;

  const userSessionProject = ctx.session?.user?.organizations
    .flatMap((org) =>
      org.projects.map((project) => ({ ...project, organization: org })),
    )
    .find(({ id }) => id === projectId);

  const hasPublicAccess =
    !userSessionProject &&
    session?.public === true &&
    !(await isPublicSharingDisabledForProject({
      prisma: ctx.prisma,
      projectId,
    }));

  if (!userSessionProject && !hasPublicAccess) {
    logger.error(
      `User ${ctx.session?.user?.id} is not a member of project ${projectId}`,
    );
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message:
        "User is not a member of this project and this session is not public",
    });
  }

  addUserToSpan({ projectId }, ctx.requestSpan);

  return next({ ctx });
});

export const protectedGetSessionProcedure = withOtelTracingProcedure
  .use(withErrorHandling)
  .use(withAccessAuditLog)
  .use(enforceSessionAccess);

const inputAdminSchema = z.object({
  adminApiKey: z.string(),
});

/** Reusable middleware that enforces admin API key authentication */
const enforceAdminAuth = t.middleware(async (opts) => {
  const { ctx, next } = opts;

  const actualInput = await opts.getRawInput();
  const result = inputAdminSchema.safeParse(actualInput);
  if (!result.success) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Invalid input, adminApiKey is required",
    });
  }

  const adminAuthResult = AdminApiAuthService.verifyAdminAuthFromAuthString(
    result.data.adminApiKey,
  );

  if (!adminAuthResult.isAuthorized) {
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message: adminAuthResult.error,
    });
  }

  return next({
    ctx: withAuthorizationContext(ctx, adminContext()),
  });
});

/**
 * Admin authenticated procedure
 *
 * This procedure requires a valid admin API key in the Authorization header.
 * It should be used for sensitive operations that require admin-level access.
 */
export const adminProcedure = withOtelTracingProcedure
  .use(withErrorHandling)
  .use(enforceAdminAuth);

// Export context types for easier reuse
// Base context from createTRPCContext
type TRPCContext = Awaited<ReturnType<typeof createTRPCContext>>;
// After `enforceUserIsAuthed`: session & user are non-null
export type AuthedSession = NonNullable<TRPCContext["session"]> & {
  user: NonNullable<NonNullable<TRPCContext["session"]>["user"]>;
  principal: NonNullable<NonNullable<TRPCContext["session"]>["principal"]>;
};
// After `enforceUserIsAuthedAndProjectMember`: extra fields guaranteed
export type ProjectAuthedContext = Omit<TRPCContext, "session"> & {
  session: AuthedSession & {
    orgId: string;
    projectId: string;
  };
};
// After `enforceIsAuthedAndOrgMember`
export type OrgAuthedContext = Omit<TRPCContext, "session"> & {
  session: AuthedSession & {
    orgId: string;
  };
};

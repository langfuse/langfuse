import type { Session } from "next-auth";
import type { Span } from "@opentelemetry/api";
import { TRPCError } from "@trpc/server";
import { prisma, Prisma } from "@langfuse/shared/src/db";
import {
  getObservationByIdFromEventsTable,
  getTraceByIdFromEventsTable,
  getProductBaseUrl,
  parseOutboundUrl,
  redis,
} from "@langfuse/shared/src/server";
import { env } from "@/src/env.mjs";
import { throwIfNoProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import {
  APP_HTML_MAX_BYTES,
  appPlacementSchema,
  appSourceSchema,
  type AppPlacement,
  type AppSource,
  type AppMount,
  type AppResource,
  type AppCallInput,
} from "../contracts";
import { isAppsUserAllowed } from "./policy";
import { prepareHostedApp } from "./package";

export function isAppsAvailable(session: Session | null): boolean {
  return isAppsUserAllowed({
    userId: session?.user?.id,
    cloudRegion: env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION,
    allowedUserIds: env.LANGFUSE_APPS_INTERNAL_USER_IDS,
  });
}

export function assertAppsAccess(
  session: Session | null,
  projectId: string,
  manage = false,
) {
  if (!isAppsAvailable(session))
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "Apps are not available",
    });
  throwIfNoProjectAccess({
    session,
    projectId,
    scope: manage ? "project:update" : "project:read",
  });
}

export function validateAppSource(value: AppSource): AppSource {
  const source = appSourceSchema.parse(value);
  if (source.mode === "hosted") {
    if (Buffer.byteLength(source.html, "utf8") > APP_HTML_MAX_BYTES)
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "App HTML exceeds the size limit",
      });
    try {
      prepareHostedApp(source.html);
    } catch {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message:
          "Unsupported app bundle. Use one self-contained HTML file with a single bundled script.",
      });
    }
    return source;
  }
  let url: URL;
  try {
    url = parseOutboundUrl(source.url);
  } catch {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "External apps require a valid URL without credentials",
    });
  }
  const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  if (
    url.protocol !== "https:" ||
    url.origin === getProductBaseUrl().origin ||
    ["langfuse.com", "langfuse.dev"].some(
      (domain) => hostname === domain || hostname.endsWith(`.${domain}`),
    )
  ) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "External apps require an HTTPS origin outside Langfuse",
    });
  }
  return { mode: "external", url: url.href };
}

function versionData(source: AppSource) {
  return source.mode === "hosted"
    ? { html: source.html, externalUrl: null }
    : { html: null, externalUrl: source.url };
}

async function auditAppMutation(
  session: Session | null,
  projectId: string,
  resourceType: "app" | "appVersion" | "appPlacement",
  resourceId: string,
  action: string,
  after: Record<string, unknown>,
) {
  const organization = session?.user?.organizations.find((org) =>
    org.projects.some((project) => project.id === projectId),
  );
  if (!session?.user || !organization)
    throw new TRPCError({ code: "FORBIDDEN" });
  await auditLog({
    userId: session.user.id,
    orgId: organization.id,
    projectId,
    resourceType,
    resourceId,
    action,
    after,
  });
}

function sourceFromVersion(version: {
  html: string | null;
  externalUrl: string | null;
}): AppSource {
  if (version.html !== null && version.externalUrl === null)
    return { mode: "hosted", html: version.html };
  if (version.externalUrl !== null && version.html === null)
    return { mode: "external", url: version.externalUrl };
  throw new TRPCError({
    code: "PRECONDITION_FAILED",
    message: "Invalid app version",
  });
}

export async function listApps(session: Session | null, projectId: string) {
  assertAppsAccess(session, projectId);
  const apps = await prisma.app.findMany({
    where: { projectId },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: {
      id: true,
      name: true,
      versions: {
        orderBy: { version: "desc" },
        select: { version: true, externalUrl: true, createdAt: true },
      },
      placements: {
        select: {
          id: true,
          version: true,
          revision: true,
          enabled: true,
          surface: true,
          config: true,
        },
      },
    },
  });
  return apps.map((app) => ({
    ...app,
    versions: app.versions.map(({ externalUrl, ...version }) => ({
      ...version,
      mode: externalUrl === null ? ("hosted" as const) : ("external" as const),
    })),
    placements: app.placements.map(({ surface, config, ...placement }) => ({
      ...placement,
      ...appPlacementSchema.parse({ surface, config }),
    })),
  }));
}

export async function createApp(
  session: Session | null,
  input: { projectId: string; name: string; source: AppSource },
) {
  assertAppsAccess(session, input.projectId, true);
  const source = validateAppSource(input.source);
  const app = await prisma.$transaction(
    async (tx) => {
      if (
        (await tx.app.count({ where: { projectId: input.projectId } })) >= 100
      )
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "This project has reached the 100-app limit",
        });
      return tx.app.create({
        data: {
          projectId: input.projectId,
          name: input.name,
          versions: { create: { version: 1, ...versionData(source) } },
          placements: { create: { surface: "app", version: 1, config: {} } },
        },
        select: { id: true, placements: { select: { id: true } } },
      });
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );
  await auditAppMutation(session, input.projectId, "app", app.id, "create", {
    version: 1,
    placementId: app.placements[0]!.id,
    mode: source.mode,
  });
  return { appId: app.id, placementId: app.placements[0]!.id };
}

export async function addAppVersion(
  session: Session | null,
  input: { projectId: string; appId: string; source: AppSource },
) {
  assertAppsAccess(session, input.projectId, true);
  const source = validateAppSource(input.source);
  try {
    const result = await prisma.$transaction(
      async (tx) => {
        const app = await tx.app.findFirst({
          where: { id: input.appId, projectId: input.projectId },
          select: {
            versions: {
              orderBy: { version: "desc" },
              take: 1,
              select: { version: true },
            },
          },
        });
        if (!app)
          throw new TRPCError({ code: "NOT_FOUND", message: "App not found" });
        const version = (app.versions[0]?.version ?? 0) + 1;
        if (version > 100)
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "This app has reached the 100-version limit",
          });
        await tx.appVersion.create({
          data: { appId: input.appId, version, ...versionData(source) },
        });
        return { version };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
    await auditAppMutation(
      session,
      input.projectId,
      "appVersion",
      `${input.appId}:${result.version}`,
      "create",
      { appId: input.appId, version: result.version, mode: source.mode },
    );
    return result;
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      ["P2002", "P2034"].includes(error.code)
    )
      throw new TRPCError({
        code: "CONFLICT",
        message: "Another version was saved. Reload and retry.",
      });
    throw error;
  }
}

async function validatePlacementTarget(
  projectId: string,
  placement: AppPlacement,
) {
  if (placement.surface === "annotation_queue") {
    if (
      !(await prisma.annotationQueue.findFirst({
        where: { id: placement.config.queueId, projectId },
        select: { id: true },
      }))
    )
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Queue does not belong to this project",
      });
  }
  if (placement.surface === "dashboard_widget") {
    if (
      !(await prisma.dashboard.findFirst({
        where: { id: placement.config.dashboardId, projectId },
        select: { id: true },
      }))
    )
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Dashboard does not belong to this project",
      });
  }
}

export async function saveAppPlacement(
  session: Session | null,
  input: {
    projectId: string;
    appId: string;
    placementId?: string;
    expectedRevision?: number;
    version: number;
    enabled: boolean;
    placement: AppPlacement;
  },
) {
  assertAppsAccess(session, input.projectId, true);
  const placement = appPlacementSchema.parse(input.placement);
  await validatePlacementTarget(input.projectId, placement);
  const version = await prisma.appVersion.findFirst({
    where: {
      appId: input.appId,
      version: input.version,
      app: { projectId: input.projectId },
    },
    select: { version: true },
  });
  if (!version)
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "App version not found",
    });
  const data = {
    version: input.version,
    enabled: input.enabled,
    surface: placement.surface,
    config: placement.config,
  };
  if (!input.placementId) {
    if (
      (await prisma.appPlacement.count({ where: { appId: input.appId } })) >=
      100
    )
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "This app has reached the 100-placement limit",
      });
    const created = await prisma.appPlacement.create({
      data: { appId: input.appId, ...data },
      select: { id: true, revision: true },
    });
    await auditAppMutation(
      session,
      input.projectId,
      "appPlacement",
      created.id,
      "create",
      {
        appId: input.appId,
        version: input.version,
        surface: placement.surface,
        revision: created.revision,
      },
    );
    return created;
  }
  if (!input.expectedRevision)
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Placement revision is required",
    });
  const result = await prisma.appPlacement.updateMany({
    where: {
      id: input.placementId,
      appId: input.appId,
      revision: input.expectedRevision,
      app: { projectId: input.projectId },
    },
    data: { ...data, revision: { increment: 1 } },
  });
  if (result.count !== 1)
    throw new TRPCError({
      code: "CONFLICT",
      message: "Placement changed. Reload before saving.",
    });
  await auditAppMutation(
    session,
    input.projectId,
    "appPlacement",
    input.placementId,
    "update",
    {
      appId: input.appId,
      version: input.version,
      surface: placement.surface,
      revision: input.expectedRevision + 1,
      enabled: input.enabled,
    },
  );
  return { id: input.placementId, revision: input.expectedRevision + 1 };
}

export async function getAuthorizedAppPlacement({
  session,
  projectId,
  placementId,
}: {
  session: Session | null;
  projectId: string;
  placementId: string;
}) {
  assertAppsAccess(session, projectId);
  const placement = await prisma.appPlacement.findFirst({
    where: { id: placementId, enabled: true, app: { projectId } },
    include: {
      app: { select: { id: true, name: true, projectId: true } },
      pinnedVersion: true,
    },
  });
  if (!placement)
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "App placement not found",
    });
  const parsedPlacement = appPlacementSchema.parse({
    surface: placement.surface,
    config: placement.config,
  });
  if (parsedPlacement.surface !== "app") {
    const surfaceScopes = {
      annotation_queue: "annotationQueues:read",
      dashboard_widget: "dashboards:read",
      tool_call: "traces:read",
    } as const;
    const scope = surfaceScopes[parsedPlacement.surface];
    throwIfNoProjectAccess({ session, projectId, scope });
  }
  await validatePlacementTarget(projectId, parsedPlacement);
  return {
    app: placement.app,
    placement: {
      id: placement.id,
      version: placement.version,
      revision: placement.revision,
      enabled: placement.enabled,
      ...parsedPlacement,
    },
    source: sourceFromVersion(placement.pinnedVersion),
  };
}

async function authorizeResource(
  session: Session | null,
  projectId: string,
  placement: AppPlacement,
  resource?: AppResource,
): Promise<AppResource | undefined> {
  if (!resource) {
    if (
      placement.surface === "annotation_queue" ||
      placement.surface === "tool_call"
    )
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "This placement requires a selected resource",
      });
    return undefined;
  }
  if (
    placement.surface !== "annotation_queue" &&
    placement.surface !== "tool_call"
  )
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "This placement does not accept a selected resource",
    });
  throwIfNoProjectAccess({
    session,
    projectId,
    scope: resource.type === "session" ? "sessions:read" : "traces:read",
  });
  if (placement.surface === "annotation_queue") {
    throwIfNoProjectAccess({
      session,
      projectId,
      scope: "annotationQueues:read",
    });
    const queueObjectTypes = {
      trace: "TRACE",
      observation: "OBSERVATION",
      session: "SESSION",
    } as const;
    const item = await prisma.annotationQueueItem.findFirst({
      where: {
        projectId,
        queueId: placement.config.queueId,
        objectId: resource.id,
        objectType: queueObjectTypes[resource.type],
      },
      select: { id: true },
    });
    if (!item)
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Annotation item not found",
      });
  }
  if (resource.type === "session") {
    if (
      placement.surface === "tool_call" ||
      !(await prisma.traceSession.findUnique({
        where: { id_projectId: { id: resource.id, projectId } },
        select: { id: true },
      }))
    )
      throw new TRPCError({ code: "NOT_FOUND", message: "Session not found" });
    return { type: "session", id: resource.id };
  }
  if (resource.type === "trace") {
    if (placement.surface === "tool_call")
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "A tool-call placement requires an observation",
      });
    const trace = await getTraceByIdFromEventsTable({
      projectId,
      traceId: resource.id,
      excludeInputOutput: true,
      excludeMetadata: true,
    });
    if (!trace)
      throw new TRPCError({ code: "NOT_FOUND", message: "Trace not found" });
    return { type: "trace", id: trace.id };
  }
  const observation = await getObservationByIdFromEventsTable({
    projectId,
    id: resource.id,
    fetchWithInputOutput: false,
  });
  if (
    !observation ||
    (resource.traceId && resource.traceId !== observation.traceId)
  )
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "Observation not found",
    });
  if (
    placement.surface === "tool_call" &&
    (observation.type !== "TOOL" ||
      observation.name !== placement.config.toolName)
  )
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Observation does not match this tool-call placement",
    });
  return {
    type: "observation",
    id: observation.id,
    ...(observation.traceId ? { traceId: observation.traceId } : {}),
  };
}

export async function mountApp(
  session: Session | null,
  input: { projectId: string; placementId: string; resource?: AppResource },
): Promise<AppMount> {
  const mount = await getAuthorizedAppPlacement({ session, ...input });
  const resource = await authorizeResource(
    session,
    input.projectId,
    mount.placement,
    input.resource,
  );
  return {
    projectId: input.projectId,
    app: { id: mount.app.id, name: mount.app.name },
    placement: mount.placement,
    source:
      mount.source.mode === "hosted"
        ? { mode: "hosted", html: prepareHostedApp(mount.source.html) }
        : validateAppSource(mount.source),
    context: {
      projectId: input.projectId,
      app: { id: mount.app.id, version: mount.placement.version },
      placement: {
        id: mount.placement.id,
        surface: mount.placement.surface,
        target: placementTarget(mount.placement),
      },
      viewer: { id: session!.user!.id, name: session!.user!.name ?? null },
      ...(resource ? { resource } : {}),
    },
  };
}

function placementTarget(
  placement: AppPlacement,
): AppMount["context"]["placement"]["target"] {
  switch (placement.surface) {
    case "app":
      return {};
    case "annotation_queue":
      return { queueId: placement.config.queueId };
    case "dashboard_widget":
      return { dashboardId: placement.config.dashboardId };
    case "tool_call":
      return { toolName: placement.config.toolName };
  }
}

export async function callApp(
  session: Session | null,
  input: AppCallInput,
  span?: Span,
) {
  const mount = await getAuthorizedAppPlacement({
    session,
    projectId: input.projectId,
    placementId: input.placementId,
  });
  if (mount.source.mode !== "hosted")
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "External apps have no Langfuse data bridge",
    });
  if (
    mount.placement.version !== input.version ||
    mount.placement.revision !== input.placementRevision
  )
    throw new TRPCError({
      code: "CONFLICT",
      message: "App placement changed. Reload the app.",
    });
  await authorizeResource(
    session,
    input.projectId,
    mount.placement,
    input.resource,
  );
  span?.setAttributes({
    "langfuse.app.id": mount.app.id,
    "langfuse.app.version": mount.placement.version,
    "langfuse.app.placement_id": mount.placement.id,
    "langfuse.project.id": input.projectId,
    "langfuse.app.method": input.method,
  });
  if (!redis)
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "App reads are temporarily unavailable",
    });
  const count = await redis.eval(
    "local count = redis.call('INCR', KEYS[1]); if count == 1 then redis.call('EXPIRE', KEYS[1], 60) end; return count",
    1,
    `apps:calls:${input.projectId}:${session!.user!.id}`,
  );
  if (typeof count !== "number" || count > 60)
    throw new TRPCError({
      code: "TOO_MANY_REQUESTS",
      message: "App request limit exceeded",
    });
  const project = await prisma.project.findFirst({
    where: { id: input.projectId, deletedAt: null },
    select: { id: true, name: true },
  });
  if (!project)
    throw new TRPCError({ code: "NOT_FOUND", message: "Project not found" });
  return {
    result: project,
    identity: {
      appId: mount.app.id,
      version: mount.placement.version,
      placementId: mount.placement.id,
      projectId: project.id,
    },
  };
}

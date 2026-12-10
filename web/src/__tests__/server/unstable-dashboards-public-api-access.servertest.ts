import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import path from "node:path";
import type { NextApiRequest, NextApiResponse } from "next";
import { createMocks } from "node-mocks-http";
import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@langfuse/shared/src/db";
import {
  createApiKey,
  createBasicAuthHeader,
  createOrgProjectAndApiKey,
} from "@langfuse/shared/src/server";
import {
  OrganizationId,
  ProjectId,
  SystemRoleId,
  UserId,
} from "@langfuse/shared/rbac";
import type { HttpMethod } from "@/src/features/public-api/server/withMiddlewares";
import dashboardsHandler from "@/src/pages/api/public/unstable/dashboards/index";
import dashboardHandler from "@/src/pages/api/public/unstable/dashboards/[dashboardId]";
import placementsHandler from "@/src/pages/api/public/unstable/dashboards/[dashboardId]/placements/index";
import placementHandler from "@/src/pages/api/public/unstable/dashboards/[dashboardId]/placements/[placementId]";
import widgetsHandler from "@/src/pages/api/public/unstable/dashboard-widgets/index";
import widgetHandler from "@/src/pages/api/public/unstable/dashboard-widgets/[widgetId]";

type Handler = (req: NextApiRequest, res: NextApiResponse) => Promise<void>;
type Call = {
  query?: Record<string, string>;
  body?: Record<string, unknown>;
};

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
const widget = {
  name: "Private widget",
  description: "",
  view: "observations",
  dimensions: [],
  metrics: [{ measure: "count", agg: "count" }],
  filters: [],
  chartType: "NUMBER",
};

async function call(
  handler: Handler,
  authorization: string,
  method: HttpMethod,
  { query = {}, body }: Call = {},
) {
  const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
    method,
    query,
    body,
    headers: { authorization },
  });
  await handler(req, res);
  return { status: res._getStatusCode(), body: res._getJSONData() };
}

/** Every dashboard route by file, with a valid call for each method it serves. */
function dashboardRoutes(ids: {
  dashboardId: string;
  widgetId: string;
  placementId: string;
}) {
  const { dashboardId, widgetId, placementId } = ids;
  return {
    "dashboards/index": [
      dashboardsHandler,
      {
        GET: {},
        POST: { body: { name: "Denied dashboard", description: "" } },
      },
    ],
    "dashboards/[dashboardId]": [
      dashboardHandler,
      {
        GET: { query: { dashboardId } },
        PATCH: { query: { dashboardId }, body: { name: "Denied rename" } },
        DELETE: { query: { dashboardId } },
      },
    ],
    "dashboards/[dashboardId]/placements/index": [
      placementsHandler,
      {
        POST: {
          query: { dashboardId },
          body: { type: "preset", presetId: "home-score-analytics" },
        },
      },
    ],
    "dashboards/[dashboardId]/placements/[placementId]": [
      placementHandler,
      {
        PATCH: { query: { dashboardId, placementId }, body: { x: 3 } },
        DELETE: { query: { dashboardId, placementId } },
      },
    ],
    "dashboard-widgets/index": [
      widgetsHandler,
      {
        GET: {},
        POST: { body: { ...widget, name: "Denied widget" } },
      },
    ],
    "dashboard-widgets/[widgetId]": [
      widgetHandler,
      {
        GET: { query: { widgetId } },
        PATCH: { query: { widgetId }, body: { name: "Denied widget rename" } },
        DELETE: { query: { widgetId } },
      },
    ],
  } satisfies Record<string, [Handler, Partial<Record<HttpMethod, Call>>]>;
}

describe("unstable dashboards public API access", () => {
  let owner: Awaited<ReturnType<typeof createOrgProjectAndApiKey>>;
  let routes: ReturnType<typeof dashboardRoutes>;
  let ids: Parameters<typeof dashboardRoutes>[0];

  const keyWithRole = async (role: "VIEWER" | "INGEST") => {
    const creator = await prisma.user.create({
      data: { email: `dashboards-${role}-${randomUUID()}@example.com` },
    });
    const key = await createApiKey(prisma, {
      tenant: OrganizationId(owner.orgId),
      scope: ProjectId(owner.projectId),
      role: SystemRoleId(role),
      createdBy: UserId(creator.id),
    });
    return createBasicAuthHeader(key.publicKey, key.secretKey);
  };

  const snapshot = async () => ({
    dashboards: await prisma.dashboard.findMany({
      where: { projectId: owner.projectId },
      select: { id: true, name: true, definition: true },
    }),
    widgets: await prisma.dashboardWidget.findMany({
      where: { projectId: owner.projectId },
      select: { id: true, name: true },
    }),
    auditLogs: await prisma.auditLog.count({
      where: { projectId: owner.projectId },
    }),
  });

  beforeAll(async () => {
    owner = await createOrgProjectAndApiKey();
    const created = await call(widgetsHandler, owner.auth, "POST", {
      body: widget,
    });
    const dashboard = await call(dashboardsHandler, owner.auth, "POST", {
      body: { name: "Private dashboard", description: "" },
    });
    const placement = await call(placementsHandler, owner.auth, "POST", {
      query: { dashboardId: dashboard.body.id },
      body: { type: "widget", widgetId: created.body.id },
    });
    expect([created.status, dashboard.status, placement.status]).toEqual([
      200, 200, 200,
    ]);
    ids = {
      dashboardId: dashboard.body.id,
      widgetId: created.body.id,
      placementId: placement.body.id,
    };
    routes = dashboardRoutes(ids);
  });

  it("lists every dashboard route and rejects the methods it does not serve", async () => {
    const files = readdirSync(
      path.resolve(process.cwd(), "src/pages/api/public/unstable"),
      { recursive: true, encoding: "utf8" },
    ).flatMap((file) =>
      file.startsWith("dashboard") && file.endsWith(".ts")
        ? [file.slice(0, -3)]
        : [],
    );
    // A new dashboard route must join the table.
    expect(Object.keys(routes).sort()).toEqual(files.sort());

    // A new method on a route must join the table too.
    for (const [route, [handler, calls]] of Object.entries(routes))
      for (const method of METHODS.filter((m) => !(m in calls)))
        expect(
          (await call(handler, owner.auth, method)).status,
          `${method} ${route}`,
        ).toBe(405);
  });

  it("denies every dashboard read to a project key without dashboards:read", async () => {
    const [viewer, ingest] = await Promise.all([
      keyWithRole("VIEWER"),
      keyWithRole("INGEST"),
    ]);
    const reads = Object.entries(routes).flatMap(([route, [handler, calls]]) =>
      "GET" in calls ? [[route, handler, calls.GET] as const] : [],
    );
    expect(reads).toHaveLength(4);

    for (const [route, handler, request] of reads) {
      // Positive control: a key holding dashboards:read sees the resources.
      const allowed = await call(handler, viewer, "GET", request);
      expect(allowed.status, route).toBe(200);
      expect(JSON.stringify(allowed.body), route).toMatch(
        new RegExp(`${ids.dashboardId}|${ids.widgetId}`),
      );

      const denied = await call(handler, ingest, "GET", request);
      expect(denied.status, route).toBe(403);
      expect(JSON.stringify(denied.body), route).toContain("dashboards:read");
      expect(JSON.stringify(denied.body), route).not.toMatch(
        new RegExp(`${ids.dashboardId}|${ids.widgetId}`),
      );
    }
  });

  it("denies every dashboard write to a project key without dashboards:CUD", async () => {
    const [viewer, ingest] = await Promise.all([
      keyWithRole("VIEWER"),
      keyWithRole("INGEST"),
    ]);
    const writes = Object.entries(routes).flatMap(([route, [handler, calls]]) =>
      Object.entries(calls).flatMap(([method, request]) =>
        method === "GET"
          ? []
          : [[`${method} ${route}`, handler, method as HttpMethod, request]],
      ),
    ) as [string, Handler, HttpMethod, Call][];
    expect(writes).toHaveLength(9);
    const before = await snapshot();

    for (const auth of [viewer, ingest])
      for (const [route, handler, method, request] of writes) {
        const denied = await call(handler, auth, method, request);
        expect(denied.status, route).toBe(403);
        expect(JSON.stringify(denied.body), route).toContain("dashboards:CUD");
      }

    expect(await snapshot()).toEqual(before);
  });
});

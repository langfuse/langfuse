/** @vitest-environment node */
import { randomUUID } from "node:crypto";
import { createServer, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { NextApiRequest, NextApiResponse } from "next";
import { unzipSync, strFromU8 } from "fflate";
import { type Role } from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import { createOrgProjectAndApiKey } from "@langfuse/shared/src/server";
import { createSession } from "@/src/__tests__/fixtures/session-factory";
import * as checkProjectAccess from "@/src/features/rbac/utils/checkProjectAccess";
import handler from "@/src/pages/api/reports/[reportId]/export";
import { type ReportBlock } from "@/src/features/reports/schema";
import { saveDraft } from "@/src/features/reports/server/services/reportService";
import { MAX_EXPORT_LIVE_BLOCKS } from "@/src/features/reports/server/exportLimits";

const { mockGetServerAuthSession } = vi.hoisted(() => ({
  mockGetServerAuthSession: vi.fn(),
}));

vi.mock("@/src/server/auth", () => ({
  getServerAuthSession: (...args: unknown[]) =>
    mockGetServerAuthSession(...args),
}));

const sessionFor = ({
  userId,
  orgId,
  projectId,
  role = "OWNER",
  reportsEnabled = true,
  v4BetaEnabled = true,
}: {
  userId: string;
  orgId: string;
  projectId: string;
  role?: Role;
  reportsEnabled?: boolean;
  v4BetaEnabled?: boolean;
}) => {
  const session = createSession({
    user: { id: userId, email: `${userId}@langfuse.com`, v4BetaEnabled },
    organizations: [
      {
        id: orgId,
        role,
        plan: "cloud:enterprise",
        projects: [{ id: projectId, role, retentionDays: null, name: "proj" }],
      },
    ],
  });
  session.user.featureFlags.reports = reportsEnabled;
  return session;
};

const toJsonl = (blocks: ReportBlock[]) =>
  blocks.map((block) => JSON.stringify(block)).join("\n");

let server: HttpServer;
let baseUrl: string;
let projectId: string;
let orgId: string;
const createdUserIds: string[] = [];

beforeAll(async () => {
  const setup = await createOrgProjectAndApiKey();
  projectId = setup.projectId;
  orgId = setup.orgId;

  server = createServer(async (req, res) => {
    const { pathname, searchParams } = new URL(
      req.url ?? "",
      "http://localhost",
    );
    const reportId = pathname.replace(/^\/+/, "");
    const nextReq = Object.assign(req, {
      query: { ...Object.fromEntries(searchParams), reportId },
      cookies: {},
      body: undefined,
      env: {},
    }) as unknown as NextApiRequest;
    const nextRes = Object.assign(res, {
      status: (code: number) => {
        res.statusCode = code;
        return nextRes;
      },
      json: (body: unknown) => {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify(body));
        return nextRes;
      },
      send: (body: unknown) => {
        if (Buffer.isBuffer(body) || typeof body === "string") {
          res.end(body);
        } else {
          res.end(JSON.stringify(body));
        }
        return nextRes;
      },
    }) as unknown as NextApiResponse;
    await handler(nextReq, nextRes);
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  await prisma.organization.deleteMany({ where: { id: orgId } });
  if (createdUserIds.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  }
  await new Promise((resolve) => server.close(resolve));
});

async function createTestUser() {
  const user = await prisma.user.create({
    data: { email: `report-export-${randomUUID()}@langfuse.com` },
  });
  createdUserIds.push(user.id);
  return user;
}

const requestExport = (reportId: string, params: Record<string, string>) =>
  fetch(`${baseUrl}/${reportId}?${new URLSearchParams(params)}`);

describe("GET /api/reports/[reportId]/export", () => {
  it("enforces authentication, feature flag, RBAC, and owner isolation", async () => {
    const owner = await createTestUser();
    const otherUser = await createTestUser();
    const ownerSession = sessionFor({ userId: owner.id, orgId, projectId });

    const { reportId } = await saveDraft({
      projectId,
      ownerId: owner.id,
      title: "Private report",
      actor: { session: { ...ownerSession, orgId, projectId } },
      draft: {
        layout: { kind: "default" },
        documents: [
          {
            documentId: "main",
            title: "Private report",
            properties: {},
            jsonl: toJsonl([
              {
                id: "b1",
                schema: "text@1",
                props: {},
                content: [
                  {
                    type: "paragraph",
                    content: [{ type: "text", text: "Confidential" }],
                  },
                ],
              },
            ]),
          },
        ],
      },
    });

    mockGetServerAuthSession.mockResolvedValueOnce(null);
    const unauthRes = await requestExport(reportId, { projectId });
    expect(unauthRes.status).toBe(401);

    mockGetServerAuthSession.mockResolvedValueOnce(
      sessionFor({
        userId: owner.id,
        orgId,
        projectId,
        reportsEnabled: false,
      }),
    );
    const disabledRes = await requestExport(reportId, { projectId });
    expect(disabledRes.status).toBe(403);

    mockGetServerAuthSession.mockResolvedValueOnce(
      sessionFor({
        userId: owner.id,
        orgId,
        projectId,
        role: "NONE",
      }),
    );
    const forbiddenRes = await requestExport(reportId, { projectId });
    expect(forbiddenRes.status).toBe(403);

    mockGetServerAuthSession.mockResolvedValueOnce(
      sessionFor({ userId: otherUser.id, orgId, projectId }),
    );
    const otherOwnerRes = await requestExport(reportId, { projectId });
    expect(otherOwnerRes.status).toBe(404);
  });

  it("exports a default report as Markdown with inline fallback when live chart queries are unavailable on v3", async () => {
    const owner = await createTestUser();
    const ownerSession = sessionFor({ userId: owner.id, orgId, projectId });

    const { reportId } = await saveDraft({
      projectId,
      ownerId: owner.id,
      title: "Latency Summary",
      actor: { session: { ...ownerSession, orgId, projectId } },
      draft: {
        layout: { kind: "default" },
        documents: [
          {
            documentId: "main",
            title: "Latency Summary",
            properties: {},
            jsonl: toJsonl([
              {
                id: "intro",
                schema: "text@1",
                props: {},
                content: [
                  {
                    type: "paragraph",
                    content: [{ type: "text", text: "Overview paragraph." }],
                  },
                ],
              },
              {
                id: "chart-1",
                schema: "chart@1",
                props: {
                  config: {
                    title: "Daily errors",
                    description: "",
                    queries: [
                      {
                        id: "q1",
                        label: "Errors",
                        view: "observations",
                        dimensions: [],
                        filters: [],
                        metrics: [
                          { id: "m1", measure: "count", aggregation: "count" },
                        ],
                      },
                    ],
                    display: { chartType: "LINE_TIME_SERIES" },
                  },
                  timeRange: {
                    fromTimestamp: "2026-12-09T00:00:00.000Z",
                    toTimestamp: "2026-12-10T00:00:00.000Z",
                  },
                },
              },
            ]),
          },
        ],
      },
    });

    mockGetServerAuthSession.mockResolvedValueOnce(
      sessionFor({
        userId: owner.id,
        orgId,
        projectId,
        v4BetaEnabled: false,
      }),
    );
    const res = await requestExport(reportId, {
      projectId,
      mode: "download",
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe(
      "text/markdown; charset=utf-8",
    );
    expect(res.headers.get("content-disposition")).toContain(
      'filename="latency-summary.md"',
    );
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");

    const markdown = await res.text();
    expect(markdown).toContain("# Latency Summary");
    expect(markdown).toContain("Overview paragraph.");
    expect(markdown).toContain("Daily errors");
    expect(markdown).toMatch(/_.*v4.*_/i);
  });

  it("exports an inbox report as a .zip excluding hidden documents and supports copy mode for a visible document", async () => {
    const owner = await createTestUser();
    const ownerSession = sessionFor({ userId: owner.id, orgId, projectId });

    const { reportId } = await saveDraft({
      projectId,
      ownerId: owner.id,
      title: "Support Queue",
      actor: { session: { ...ownerSession, orgId, projectId } },
      draft: {
        layout: {
          kind: "inbox",
          documents: ["doc-visible"],
          propertyDisplay: [{ key: "status", label: "Status" }],
        },
        documents: [
          {
            documentId: "doc-visible",
            title: "Slow checkout",
            properties: { status: "Open" },
            jsonl: toJsonl([
              {
                id: "b1",
                schema: "text@1",
                props: {},
                content: [
                  {
                    type: "paragraph",
                    content: [{ type: "text", text: "Visible content." }],
                  },
                ],
              },
            ]),
          },
          {
            documentId: "doc-hidden",
            title: "Archived item",
            properties: { status: "Closed" },
            jsonl: toJsonl([
              {
                id: "b2",
                schema: "text@1",
                props: {},
                content: [
                  {
                    type: "paragraph",
                    content: [{ type: "text", text: "Should not leak." }],
                  },
                ],
              },
            ]),
          },
        ],
      },
    });

    mockGetServerAuthSession.mockResolvedValueOnce(
      sessionFor({ userId: owner.id, orgId, projectId }),
    );
    const zipRes = await requestExport(reportId, {
      projectId,
      mode: "download",
    });
    expect(zipRes.status).toBe(200);
    expect(zipRes.headers.get("content-type")).toBe("application/zip");
    expect(zipRes.headers.get("content-disposition")).toContain(
      'filename="support-queue.zip"',
    );

    const archive = unzipSync(new Uint8Array(await zipRes.arrayBuffer()));
    expect(Object.keys(archive).sort()).toEqual([
      "01-slow-checkout.md",
      "README.md",
    ]);
    expect(strFromU8(archive["README.md"])).not.toContain("Archived item");
    expect(strFromU8(archive["01-slow-checkout.md"])).toContain(
      "Visible content.",
    );

    mockGetServerAuthSession.mockResolvedValueOnce(
      sessionFor({ userId: owner.id, orgId, projectId }),
    );
    const copyVisibleRes = await requestExport(reportId, {
      projectId,
      mode: "copy",
      documentId: "doc-visible",
    });
    expect(copyVisibleRes.status).toBe(200);
    expect(copyVisibleRes.headers.get("content-type")).toBe(
      "text/markdown; charset=utf-8",
    );
    expect(await copyVisibleRes.text()).toContain("Visible content.");

    mockGetServerAuthSession.mockResolvedValueOnce(
      sessionFor({ userId: owner.id, orgId, projectId }),
    );
    const copyHiddenRes = await requestExport(reportId, {
      projectId,
      mode: "copy",
      documentId: "doc-hidden",
    });
    expect(copyHiddenRes.status).toBe(404);
  });

  it("does not count precondition-blocked live blocks against the export query budget", async () => {
    const owner = await createTestUser();
    const ownerSession = sessionFor({ userId: owner.id, orgId, projectId });
    const chartBlocks: Parameters<typeof toJsonl>[0] = Array.from(
      { length: MAX_EXPORT_LIVE_BLOCKS + 1 },
      (_, index) => ({
        id: `chart-${index + 1}`,
        schema: "chart@1",
        props: {
          config: {
            title: `Chart ${index + 1}`,
            description: "",
            queries: [
              {
                id: "q1",
                label: "Count",
                view: "observations",
                dimensions: [],
                filters: [],
                metrics: [{ id: "m1", measure: "count", aggregation: "count" }],
              },
            ],
            display: { chartType: "LINE_TIME_SERIES" },
          },
          timeRange: {
            fromTimestamp: "2026-12-09T00:00:00.000Z",
            toTimestamp: "2026-12-10T00:00:00.000Z",
          },
        },
      }),
    );

    const { reportId } = await saveDraft({
      projectId,
      ownerId: owner.id,
      title: "Large v3 Report",
      actor: { session: { ...ownerSession, orgId, projectId } },
      draft: {
        layout: { kind: "default" },
        documents: [
          {
            documentId: "main",
            title: "Large v3 Report",
            properties: {},
            jsonl: toJsonl(chartBlocks),
          },
        ],
      },
    });

    mockGetServerAuthSession.mockResolvedValueOnce(
      sessionFor({
        userId: owner.id,
        orgId,
        projectId,
        v4BetaEnabled: false,
      }),
    );

    const res = await requestExport(reportId, { projectId });
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).not.toMatch(/limit reached/i);
    expect(body).toMatch(/_.*v4.*_/i);
  });

  it("rejects exporting an inbox report that has no visible documents", async () => {
    const owner = await createTestUser();
    const ownerSession = sessionFor({ userId: owner.id, orgId, projectId });

    const { reportId } = await saveDraft({
      projectId,
      ownerId: owner.id,
      title: "Empty Inbox",
      actor: { session: { ...ownerSession, orgId, projectId } },
      draft: {
        layout: {
          kind: "inbox",
          documents: [],
        },
        documents: [
          {
            documentId: "hidden-only",
            title: "Hidden",
            properties: {},
            jsonl: toJsonl([
              {
                id: "text-1",
                schema: "text@1",
                props: {},
                content: [
                  {
                    type: "paragraph",
                    content: [{ type: "text", text: "Not visible." }],
                  },
                ],
              },
            ]),
          },
        ],
      },
    });

    mockGetServerAuthSession.mockResolvedValueOnce(
      sessionFor({ userId: owner.id, orgId, projectId }),
    );
    const downloadRes = await requestExport(reportId, { projectId });
    expect(downloadRes.status).toBe(400);

    mockGetServerAuthSession.mockResolvedValueOnce(
      sessionFor({ userId: owner.id, orgId, projectId }),
    );
    const copyRes = await requestExport(reportId, {
      projectId,
      mode: "copy",
    });
    expect(copyRes.status).toBe(400);
  });

  it("denies exporting a report when paired with a different project the caller can access", async () => {
    const owner = await createTestUser();
    const otherSetup = await createOrgProjectAndApiKey();
    const ownerSession = sessionFor({ userId: owner.id, orgId, projectId });

    const { reportId } = await saveDraft({
      projectId,
      ownerId: owner.id,
      title: "Project A Report",
      actor: { session: { ...ownerSession, orgId, projectId } },
      draft: {
        layout: { kind: "default" },
        documents: [
          {
            documentId: "main",
            title: "Project A Report",
            properties: {},
            jsonl: toJsonl([
              {
                id: "text-1",
                schema: "text@1",
                props: {},
                content: [
                  {
                    type: "paragraph",
                    content: [{ type: "text", text: "Confidential to A." }],
                  },
                ],
              },
            ]),
          },
        ],
      },
    });

    const multiProjectSession = createSession({
      user: {
        id: owner.id,
        email: `${owner.id}@langfuse.com`,
        v4BetaEnabled: true,
      },
      organizations: [
        {
          id: orgId,
          role: "OWNER",
          plan: "cloud:enterprise",
          projects: [
            { id: projectId, role: "OWNER", retentionDays: null, name: "A" },
          ],
        },
        {
          id: otherSetup.orgId,
          role: "OWNER",
          plan: "cloud:enterprise",
          projects: [
            {
              id: otherSetup.projectId,
              role: "OWNER",
              retentionDays: null,
              name: "B",
            },
          ],
        },
      ],
    });
    multiProjectSession.user.featureFlags.reports = true;

    mockGetServerAuthSession.mockResolvedValueOnce(multiProjectSession);
    const crossProjectRes = await requestExport(reportId, {
      projectId: otherSetup.projectId,
    });
    expect(crossProjectRes.status).toBe(404);
  });

  it("renders unavailable fallbacks and no live telemetry when caller lacks metrics:read and traces:read", async () => {
    const owner = await createTestUser();
    const ownerSession = sessionFor({ userId: owner.id, orgId, projectId });

    const { reportId } = await saveDraft({
      projectId,
      ownerId: owner.id,
      title: "Scoped Permissions Report",
      actor: { session: { ...ownerSession, orgId, projectId } },
      draft: {
        layout: { kind: "default" },
        documents: [
          {
            documentId: "main",
            title: "Scoped Permissions Report",
            properties: {},
            jsonl: toJsonl([
              {
                id: "chart-1",
                schema: "chart@1",
                props: {
                  config: {
                    title: "Protected metric",
                    description: "",
                    queries: [
                      {
                        id: "q1",
                        label: "Count",
                        view: "observations",
                        dimensions: [],
                        filters: [],
                        metrics: [
                          { id: "m1", measure: "count", aggregation: "count" },
                        ],
                      },
                    ],
                    display: { chartType: "LINE_TIME_SERIES" },
                  },
                  timeRange: {
                    fromTimestamp: "2026-12-09T00:00:00.000Z",
                    toTimestamp: "2026-12-10T00:00:00.000Z",
                  },
                },
              },
              {
                id: "live-table-1",
                schema: "table@1",
                props: {
                  source: {
                    kind: "query",
                    query: {
                      schema: "observations@1",
                      lookbackHours: 24,
                      limit: 5,
                      filters: [],
                    },
                  },
                  columns: [{ field: "name", label: "Name" }],
                },
              },
            ]),
          },
        ],
      },
    });

    const accessSpy = vi
      .spyOn(checkProjectAccess, "hasProjectAccess")
      .mockImplementation(({ scope }) => scope === "reports:read");
    try {
      mockGetServerAuthSession.mockResolvedValueOnce(
        sessionFor({
          userId: owner.id,
          orgId,
          projectId,
          v4BetaEnabled: true,
        }),
      );
      const res = await requestExport(reportId, { projectId });
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe(
        "text/markdown; charset=utf-8",
      );
      const markdown = await res.text();
      expect(markdown).toMatch(/_.*metrics:read.*_/);
      expect(markdown).toMatch(/_.*traces:read.*_/);
      expect(markdown).not.toContain("| Name |");
    } finally {
      accessSpy.mockRestore();
    }
  });

  it("exports an inbox report as a combined PDF excluding hidden documents and rejects copy mode", async () => {
    const owner = await createTestUser();
    const ownerSession = sessionFor({ userId: owner.id, orgId, projectId });

    const { reportId } = await saveDraft({
      projectId,
      ownerId: owner.id,
      title: "Incident Digest",
      actor: { session: { ...ownerSession, orgId, projectId } },
      draft: {
        layout: {
          kind: "inbox",
          documents: ["doc-visible"],
          propertyDisplay: [{ key: "status", label: "Status" }],
        },
        documents: [
          {
            documentId: "doc-visible",
            title: "API timeout spike",
            properties: { status: "Open" },
            jsonl: toJsonl([
              {
                id: "b1",
                schema: "text@1",
                props: {},
                content: [
                  {
                    type: "paragraph",
                    content: [{ type: "text", text: "Visible PDF body." }],
                  },
                ],
              },
            ]),
          },
          {
            documentId: "doc-hidden",
            title: "Hidden draft",
            properties: { status: "Closed" },
            jsonl: toJsonl([
              {
                id: "b2",
                schema: "text@1",
                props: {},
                content: [
                  {
                    type: "paragraph",
                    content: [{ type: "text", text: "Secret hidden body." }],
                  },
                ],
              },
            ]),
          },
        ],
      },
    });

    mockGetServerAuthSession.mockResolvedValueOnce(
      sessionFor({ userId: owner.id, orgId, projectId }),
    );
    const pdfRes = await requestExport(reportId, {
      projectId,
      format: "pdf",
      mode: "download",
    });

    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers.get("content-type")).toBe("application/pdf");
    expect(pdfRes.headers.get("content-disposition")).toContain(
      'filename="incident-digest.pdf"',
    );
    expect(pdfRes.headers.get("cache-control")).toBe("private, no-store");
    expect(pdfRes.headers.get("x-content-type-options")).toBe("nosniff");

    const pdfBytes = Buffer.from(await pdfRes.arrayBuffer());
    expect(pdfBytes.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    // Page 1 = index/summary, Page 2 = doc-visible (doc-hidden excluded)
    const pageMatches = pdfBytes
      .toString("latin1")
      .match(/\/Type\s+\/Page\b(?!s)/g);
    expect(pageMatches?.length).toBe(2);

    mockGetServerAuthSession.mockResolvedValueOnce(
      sessionFor({ userId: owner.id, orgId, projectId }),
    );
    const copyPdfRes = await requestExport(reportId, {
      projectId,
      format: "pdf",
      mode: "copy",
    });
    expect(copyPdfRes.status).toBe(400);
  });
});

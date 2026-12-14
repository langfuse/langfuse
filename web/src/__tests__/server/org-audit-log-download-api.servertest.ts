/* oxlint-disable no-promise-executor-return -- baseline before rule enablement */
/** @vitest-environment node */
import { randomUUID } from "node:crypto";
import { createServer, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { NextApiRequest, NextApiResponse } from "next";
import { type Role } from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import {
  convertDateToClickhouseDateTime,
  createAuditLogsCh,
} from "@langfuse/shared/src/server";
import { createSession } from "@/src/__tests__/fixtures/session-factory";
import handler from "@/src/pages/api/organization/[orgId]/audit-logs/download";

const { mockGetServerAuthSession } = vi.hoisted(() => ({
  mockGetServerAuthSession: vi.fn(),
}));

vi.mock("@/src/server/auth", () => ({
  getServerAuthSession: (...args: unknown[]) =>
    mockGetServerAuthSession(...args),
}));

const sessionFor = (orgId: string, role: Role) =>
  createSession({
    organizations: [
      {
        id: orgId,
        role,
        plan: "cloud:enterprise",
        projects: [{ id: "project-1", retentionDays: null, name: "project" }],
      },
    ],
  });

// A real response, because the route pipes the file into it.
let server: HttpServer;
let baseUrl: string;

beforeAll(async () => {
  server = createServer(async (req, res) => {
    const { searchParams } = new URL(req.url ?? "", "http://localhost");
    const nextReq = Object.assign(req, {
      query: Object.fromEntries(searchParams),
    }) as NextApiRequest;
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
    }) as unknown as NextApiResponse;
    await handler(nextReq, nextRes);
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

const download = (orgId: string, format: string) =>
  fetch(`${baseUrl}/?${new URLSearchParams({ orgId, format })}`);

const at = (minute: number) =>
  convertDateToClickhouseDateTime(
    new Date(`2026-11-01T10:${String(minute).padStart(2, "0")}:00Z`),
  );

describe("GET /api/organization/[orgId]/audit-logs/download", () => {
  it("downloads the organization-level events, newest first", async () => {
    const orgId = randomUUID();
    const [membershipChange, , , projectCreate] = await createAuditLogsCh([
      {
        org_id: orgId,
        timestamp: at(1),
        resource_type: "orgMembership",
        action: "update",
        actor_email: "owner@example.com",
        before: JSON.stringify({ role: "MEMBER" }),
        after: JSON.stringify({ role: "ADMIN" }),
      },
      { org_id: orgId, project_id: "project-1", timestamp: at(2) },
      { org_id: orgId, timestamp: at(3), support_access: true },
      {
        org_id: orgId,
        timestamp: at(4),
        resource_type: "project",
        action: "create",
      },
    ]);
    mockGetServerAuthSession.mockResolvedValue(sessionFor(orgId, "ADMIN"));

    const res = await download(orgId, "JSON");

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Disposition")).toBe(
      'attachment; filename="organization-audit-logs.json"',
    );
    const rows = await res.json();
    expect(rows.map((row: { id: string }) => row.id)).toEqual([
      projectCreate.id,
      membershipChange.id,
    ]);
    expect(rows[1]).toMatchObject({
      orgId,
      projectId: null,
      resourceType: "orgMembership",
      action: "update",
      actorEmail: "owner@example.com",
      before: JSON.stringify({ role: "MEMBER" }),
      after: JSON.stringify({ role: "ADMIN" }),
    });

    const csv = await download(orgId, "CSV");
    expect(csv.status).toBe(200);
    const [header, ...lines] = (await csv.text()).trim().split("\n");
    expect(header).toContain('"resourceType"');
    expect(lines).toHaveLength(2);

    expect(
      await prisma.auditLog.count({
        where: {
          orgId,
          resourceType: "organization",
          resourceId: orgId,
          action: "downloadAuditLogs",
        },
      }),
    ).toBe(2);
  });

  it("rejects members who cannot read the organization audit log", async () => {
    const orgId = randomUUID();
    mockGetServerAuthSession.mockResolvedValue(sessionFor(orgId, "MEMBER"));

    const res = await download(orgId, "CSV");

    expect(res.status).toBe(403);
    expect(res.headers.get("Content-Disposition")).toBeNull();
  });
});

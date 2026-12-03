/** @vitest-environment node */
import { randomUUID } from "node:crypto";
import type { NextApiRequest, NextApiResponse } from "next";
import { createMocks } from "node-mocks-http";
import { type Role } from "@langfuse/shared";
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

const download = async (orgId: string, format: string) => {
  const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
    method: "GET",
    query: { orgId, format },
  });
  // ServerResponse.write reports backpressure; the mock returns nothing.
  const write = res.write.bind(res);
  res.write = ((...args: Parameters<typeof res.write>) => {
    write(...args);
    return true;
  }) as typeof res.write;
  await handler(req, res);
  return res;
};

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

    expect(res._getStatusCode()).toBe(200);
    expect(res.getHeader("Content-Disposition")).toBe(
      'attachment; filename="organization-audit-logs.json"',
    );
    const rows = JSON.parse(res._getData());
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
    expect(csv._getStatusCode()).toBe(200);
    const [header, ...lines] = csv._getData().trim().split("\n");
    expect(header).toContain('"resourceType"');
    expect(lines).toHaveLength(2);
  });

  it("rejects members who cannot read the organization audit log", async () => {
    const orgId = randomUUID();
    mockGetServerAuthSession.mockResolvedValue(sessionFor(orgId, "MEMBER"));

    const res = await download(orgId, "CSV");

    expect(res._getStatusCode()).toBe(403);
    expect(res.getHeader("Content-Disposition")).toBeUndefined();
  });
});

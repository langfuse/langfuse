import { randomUUID } from "node:crypto";
import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@langfuse/shared/src/db";
import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { APP_EXAMPLE_HTML } from "@/src/features/apps/authoring";
import {
  addAppVersion,
  callApp,
  createApp,
  getAuthorizedAppPlacement,
  saveAppPlacement,
} from "@/src/features/apps/server/service";

vi.mock("@/src/env.mjs", () => ({
  env: {
    LANGFUSE_APPS_INTERNAL_USER_IDS: "apps-test-admin,apps-test-viewer",
    NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: "EU",
  },
}));

const orgId = randomUUID();
const projectId = randomUUID();
const otherProjectId = randomUUID();
const session = (role: "ADMIN" | "VIEWER", id: string) =>
  createSession({
    user: { id },
    organizations: [
      { id: orgId, role: "NONE", projects: [{ id: projectId, role }] },
    ],
  });
const admin = session("ADMIN", "apps-test-admin");
const viewer = session("VIEWER", "apps-test-viewer");
const html = APP_EXAMPLE_HTML;

beforeAll(async () => {
  await prisma.organization.create({ data: { id: orgId, name: "Apps test" } });
  await prisma.project.createMany({
    data: [
      { id: projectId, orgId, name: "Apps" },
      { id: otherProjectId, orgId, name: "Other" },
    ],
  });
});
afterAll(async () => {
  await prisma.organization.delete({ where: { id: orgId } });
});

describe("Apps persistence boundaries", () => {
  it("deletes app versions and placements with their owning project", async () => {
    const disposableProjectId = randomUUID();
    await prisma.project.create({
      data: { id: disposableProjectId, orgId, name: "Disposable Apps" },
    });
    const owner = createSession({
      user: { id: "apps-test-admin" },
      organizations: [
        {
          id: orgId,
          role: "NONE",
          projects: [{ id: disposableProjectId, role: "ADMIN" }],
        },
      ],
    });
    try {
      const app = await createApp(owner, {
        projectId: disposableProjectId,
        name: "Disposable",
        source: { mode: "external", url: "https://example.test/app" },
      });
      await prisma.project.delete({ where: { id: disposableProjectId } });
      expect(
        await prisma.app.findUnique({ where: { id: app.appId } }),
      ).toBeNull();
      expect(
        await prisma.appVersion.count({ where: { appId: app.appId } }),
      ).toBe(0);
      expect(
        await prisma.appPlacement.count({ where: { appId: app.appId } }),
      ).toBe(0);
    } finally {
      await prisma.project.deleteMany({ where: { id: disposableProjectId } });
    }
  });

  it("keeps versions immutable and allows only one placement edit at the expected revision", async () => {
    await expect(
      createApp(viewer, {
        projectId,
        name: "Denied",
        source: { mode: "hosted", html },
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    const app = await createApp(admin, {
      projectId,
      name: "Test",
      source: { mode: "hosted", html },
    });
    const next = await addAppVersion(admin, {
      projectId,
      appId: app.appId,
      source: {
        mode: "hosted",
        html: html.replace("Project explorer", "Updated"),
      },
    });
    expect(next.version).toBe(2);
    expect(
      (
        await getAuthorizedAppPlacement({
          session: viewer,
          projectId,
          placementId: app.placementId,
        })
      ).placement.version,
    ).toBe(1);
    const save = () =>
      saveAppPlacement(admin, {
        projectId,
        appId: app.appId,
        placementId: app.placementId,
        expectedRevision: 1,
        version: 2,
        enabled: true,
        placement: { surface: "app", config: {} },
      });
    const attempts = await Promise.allSettled([save(), save()]);
    expect(
      attempts.filter((attempt) => attempt.status === "fulfilled"),
    ).toHaveLength(1);
    const rejection = attempts.find((attempt) => attempt.status === "rejected");
    expect(
      rejection?.status === "rejected" ? rejection.reason : null,
    ).toMatchObject({ code: "CONFLICT" });
    expect(
      await prisma.appVersion.findUnique({
        where: { appId_version: { appId: app.appId, version: 1 } },
        select: { html: true },
      }),
    ).toEqual({ html });
    await expect(
      callApp(viewer, {
        projectId,
        placementId: app.placementId,
        version: 1,
        placementRevision: 1,
        method: "project.get",
        params: {},
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(
      getAuthorizedAppPlacement({
        session: admin,
        projectId: otherProjectId,
        placementId: app.placementId,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("rejects foreign placement targets and gives external apps no data bridge", async () => {
    const app = await createApp(admin, {
      projectId,
      name: "External",
      source: { mode: "external", url: "https://example.test/app" },
    });
    const queue = await prisma.annotationQueue.create({
      data: { projectId: otherProjectId, name: "Other queue" },
    });
    await expect(
      saveAppPlacement(admin, {
        projectId,
        appId: app.appId,
        version: 1,
        enabled: true,
        placement: {
          surface: "annotation_queue",
          config: { queueId: queue.id, heightPx: 400, scrollbars: true },
        },
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      callApp(viewer, {
        projectId,
        placementId: app.placementId,
        version: 1,
        placementRevision: 1,
        method: "project.get",
        params: {},
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      createApp(admin, {
        projectId,
        name: "Unsafe origin",
        source: { mode: "external", url: "https://cloud.langfuse.com/app" },
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});

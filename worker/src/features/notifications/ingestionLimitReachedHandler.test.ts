import { randomUUID } from "crypto";
import { createOrgMembership } from "@langfuse/shared/memberships";
import { prisma } from "@langfuse/shared/src/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { env } from "../../env";
import { handleIngestionLimitReachedNotification } from "./ingestionLimitReachedHandler";

const sendMail = vi.hoisted(() => vi.fn());

vi.mock("@langfuse/shared/src/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@langfuse/shared/src/server")>()),
  createMailTransport: () => ({ sendMail }),
}));

describe("handleIngestionLimitReachedNotification", () => {
  const [orgId, projectId, userId] = [randomUUID(), randomUUID(), randomUUID()];
  const email = `${userId}@example.com`;
  const originalEnv = { ...env };

  beforeAll(async () => {
    Object.assign(env, {
      EMAIL_FROM_ADDRESS: "from@example.com",
      SMTP_CONNECTION_URL: "smtp://localhost",
      NEXTAUTH_URL: "http://localhost:3000",
    });
    await prisma.user.create({ data: { id: userId, email } });
    await prisma.organization.create({
      data: {
        id: orgId,
        name: "org",
        projects: { create: { id: projectId, name: "project" } },
      },
    });
    await createOrgMembership(prisma, { orgId, userId, role: "OWNER" });
  });

  afterAll(async () => {
    Object.assign(env, originalEnv);
    await prisma.organization.delete({ where: { id: orgId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  it.each([
    { enforcedByOrg: true, path: `/organization/${orgId}/settings` },
    { enforcedByOrg: false, path: `/project/${projectId}/settings` },
  ])(
    "links a project limit to the settings that can change it (enforcedByOrg: $enforcedByOrg)",
    async ({ enforcedByOrg, path }) => {
      sendMail.mockClear();

      await handleIngestionLimitReachedNotification({
        orgId,
        projectId,
        enforcedByOrg,
        interval: "DAILY",
        limitValue: 100,
        resetsAt: "2026-12-30T00:00:00.000Z",
      });

      expect(sendMail).toHaveBeenCalledOnce();
      expect(sendMail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: email,
          html: expect.stringContaining(`href="http://localhost:3000${path}`),
        }),
      );
    },
  );
});

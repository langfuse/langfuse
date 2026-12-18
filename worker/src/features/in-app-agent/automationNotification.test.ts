import { beforeEach, describe, expect, it, vi } from "vitest";
import { SlackApiError, SlackService } from "@langfuse/shared/src/server";
import { prisma } from "@langfuse/shared/src/db";
import { createAutomationNotificationTool } from "./automationNotificationTool";
import { deliverAutomationNotification } from "./deliverAutomationNotification";

const projectId = "proj-notif-test";
const ownerUserId = "user-notif-test";
const automationId = "auto-notif-test";
const automationRunId = "run-notif-test";
const destinationId = "dest-notif-test";
const reportId = "rep-notif-test";

describe("Halo automation notifications", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe("create_notification tool", () => {
    it("rejects text@1 report blocks and only allows chart@1 or table@1", async () => {
      vi.spyOn(
        prisma.haloAutomationRunNotification,
        "findUnique",
      ).mockResolvedValue(null);
      vi.spyOn(prisma.slackIntegration, "findUnique").mockResolvedValue({
        id: "slack-1",
      } as never);
      vi.spyOn(prisma.report, "findFirst").mockResolvedValue({
        id: reportId,
        versions: [{ version: 2 }],
      } as never);
      vi.spyOn(prisma, "$queryRaw").mockResolvedValue([
        {
          title: "Main",
          blocks: [
            {
              id: "blk-text",
              schema: "text@1",
              props: {},
              content: [],
            },
          ],
        },
      ]);

      const tool = createAutomationNotificationTool({
        projectId,
        automationRunId,
        ownerUserId,
        destinations: [
          { id: destinationId, type: "SLACK", channelName: "ops" },
        ],
      });

      const result = await tool.execute!(
        {
          title: "Daily digest",
          text: "Summary text",
          reportBlocks: [{ reportId, blockId: "blk-text" }],
        },
        {} as never,
      );

      expect(result).toMatchObject({ ok: false });
      expect((result as { error: string }).error).toContain("text@1");
    });

    it("enforces at most one notification per automation run", async () => {
      vi.spyOn(
        prisma.haloAutomationRunNotification,
        "findUnique",
      ).mockResolvedValue({ id: "existing-notif" } as never);

      const tool = createAutomationNotificationTool({
        projectId,
        automationRunId,
        ownerUserId,
        destinations: [
          { id: destinationId, type: "SLACK", channelName: "ops" },
        ],
      });

      const result = await tool.execute!(
        { title: "Second", text: "Should be rejected" },
        {} as never,
      );

      expect(result).toMatchObject({ ok: false });
      expect((result as { error: string }).error).toContain("already");
    });

    it("persists a PENDING notification when referencing a valid table@1 block", async () => {
      vi.spyOn(
        prisma.haloAutomationRunNotification,
        "findUnique",
      ).mockResolvedValue(null);
      vi.spyOn(prisma.slackIntegration, "findUnique").mockResolvedValue({
        id: "slack-1",
      } as never);
      vi.spyOn(prisma.report, "findFirst").mockResolvedValue({
        id: reportId,
        versions: [{ version: 3 }],
      } as never);
      vi.spyOn(prisma, "$queryRaw").mockResolvedValue([
        {
          title: "Main",
          blocks: [
            {
              id: "blk-table",
              schema: "table@1",
              props: {
                columns: ["Model", "Errors"],
                rows: [{ id: "r1", cells: ["gpt-4o", 4] }],
              },
            },
          ],
        },
      ]);
      const createSpy = vi
        .spyOn(prisma.haloAutomationRunNotification, "create")
        .mockResolvedValue({ id: "notif-123" } as never);

      const tool = createAutomationNotificationTool({
        projectId,
        automationRunId,
        ownerUserId,
        destinations: [
          { id: destinationId, type: "SLACK", channelName: "ops" },
        ],
      });

      const result = await tool.execute!(
        {
          title: "Daily error summary",
          text: "4 errors detected.",
          link: `/project/${projectId}/reports/${reportId}`,
          reportBlocks: [{ reportId, blockId: "blk-table" }],
        },
        {} as never,
      );

      expect(result).toMatchObject({
        ok: true,
        notificationId: "notif-123",
        attachedReportBlocks: 1,
      });
      expect(createSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            automationRunId,
            title: "Daily error summary",
            status: "PENDING",
          }),
        }),
      );
    });
  });

  describe("deliverAutomationNotification", () => {
    it("skips delivery when automation run did not SUCCEED", async () => {
      vi.spyOn(
        prisma.haloAutomationRunNotification,
        "findUnique",
      ).mockResolvedValue({
        id: "notif-1",
        automationRunId,
        title: "Digest",
        text: "Body",
        link: null,
        reportBlocks: [],
        status: "PENDING",
        deliveryResults: null,
        automationRun: {
          id: automationRunId,
          status: "FAILED",
          automation: {
            id: automationId,
            name: "Daily summary",
            projectId,
            deletedAt: null,
            createdByUserId: ownerUserId,
            notificationDestinations: [
              {
                id: destinationId,
                type: "SLACK",
                enabled: true,
                config: {
                  channelId: "C123",
                  channelName: "ops",
                  isPrivate: false,
                },
              },
            ],
          },
        },
      } as never);

      const updateSpy = vi
        .spyOn(prisma.haloAutomationRunNotification, "update")
        .mockResolvedValue({} as never);
      const slackSpy = vi.spyOn(SlackService, "getInstance");

      await deliverAutomationNotification({ projectId, automationRunId });

      expect(slackSpy).not.toHaveBeenCalled();
      expect(updateSpy).toHaveBeenCalledWith({
        where: { id: "notif-1" },
        data: {
          status: "FAILED",
          deliveryResults: [],
        },
      });
    });

    it("rasterizes table@1 SVG to PNG and uploads via files.uploadV2, falling back cleanly on missing_scope", async () => {
      vi.spyOn(
        prisma.haloAutomationRunNotification,
        "findUnique",
      ).mockResolvedValue({
        id: "notif-2",
        automationRunId,
        title: "Error digest",
        text: "See table below.",
        link: `/project/${projectId}/reports/${reportId}`,
        reportBlocks: [
          {
            reportId,
            documentId: "main",
            blockId: "blk-table",
            revision: 1,
            caption: "Errors by model",
          },
        ],
        status: "PENDING",
        deliveryResults: null,
        automationRun: {
          id: automationRunId,
          status: "SUCCEEDED",
          automation: {
            id: automationId,
            name: "Daily summary",
            projectId,
            deletedAt: null,
            createdByUserId: ownerUserId,
            notificationDestinations: [
              {
                id: destinationId,
                type: "SLACK",
                enabled: true,
                config: {
                  channelId: "C123",
                  channelName: "ops",
                  isPrivate: false,
                },
              },
            ],
          },
        },
      } as never);

      vi.spyOn(prisma.report, "findFirst").mockResolvedValue({
        id: reportId,
        title: "Ops Report",
        versions: [{ version: 1 }],
      } as never);
      vi.spyOn(prisma, "$queryRaw").mockResolvedValue([
        {
          title: "Main",
          blocks: [
            {
              id: "blk-table",
              schema: "table@1",
              props: {
                columns: ["Model", "Errors"],
                rows: [{ id: "r1", cells: ["gpt-4o", 4] }],
              },
            },
          ],
        },
      ]);

      const sendMessage = vi
        .fn()
        .mockResolvedValue({ messageTs: "1700000000.000100", channel: "C123" });
      const uploadFile = vi
        .fn()
        .mockRejectedValue(
          new SlackApiError("Missing files:write scope", "missing_scope"),
        );

      vi.spyOn(SlackService, "getInstance").mockReturnValue({
        getWebClientForProject: vi.fn().mockResolvedValue({}),
        sendMessage,
        uploadFile,
      } as never);

      const updateSpy = vi
        .spyOn(prisma.haloAutomationRunNotification, "update")
        .mockResolvedValue({} as never);

      await deliverAutomationNotification({ projectId, automationRunId });

      // Uploaded a valid PNG buffer (starts with PNG magic header)
      expect(uploadFile).toHaveBeenCalledTimes(1);
      const uploadedBuffer = uploadFile.mock.calls[0]?.[0]?.file as Buffer;
      expect(Buffer.isBuffer(uploadedBuffer)).toBe(true);
      expect(uploadedBuffer.subarray(0, 4).toString("hex")).toBe("89504e47");

      // Main message + fallback message sent
      expect(sendMessage).toHaveBeenCalledTimes(2);

      // Marked DELIVERED with imageFallback: true
      expect(updateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "notif-2" },
          data: expect.objectContaining({
            status: "DELIVERED",
            deliveryResults: [
              expect.objectContaining({
                destinationId,
                status: "DELIVERED",
                imageFallback: true,
              }),
            ],
          }),
        }),
      );
    });

    it("marks notification FAILED when no enabled destinations remain", async () => {
      vi.spyOn(
        prisma.haloAutomationRunNotification,
        "findUnique",
      ).mockResolvedValue({
        id: "notif-3",
        title: "Daily summary",
        text: "No destinations left.",
        link: null,
        reportBlocks: [],
        status: "PENDING",
        deliveryResults: null,
        automationRun: {
          id: automationRunId,
          status: "SUCCEEDED",
          automation: {
            id: automationId,
            name: "Daily check",
            projectId,
            deletedAt: null,
            createdByUserId: ownerUserId,
            notificationDestinations: [],
          },
        },
      } as never);

      const updateSpy = vi
        .spyOn(prisma.haloAutomationRunNotification, "update")
        .mockResolvedValue({} as never);

      await deliverAutomationNotification({ projectId, automationRunId });

      expect(updateSpy).toHaveBeenCalledWith({
        where: { id: "notif-3" },
        data: {
          status: "FAILED",
          deliveryResults: [],
        },
      });
    });

    it("does not duplicate the main Slack message on retry when messageTs was already persisted", async () => {
      vi.spyOn(
        prisma.haloAutomationRunNotification,
        "findUnique",
      ).mockResolvedValue({
        id: "notif-4",
        title: "Daily summary",
        text: "Retry after fallback failure.",
        link: null,
        reportBlocks: [
          {
            reportId,
            documentId: "main",
            blockId: "blk-table",
            revision: 1,
          },
        ],
        status: "PENDING",
        deliveryResults: [
          {
            destinationId,
            type: "SLACK",
            status: "FAILED",
            channelId: "C123",
            messageTs: "1700000000.000100",
            error: "temporary failure",
          },
        ],
        automationRun: {
          id: automationRunId,
          status: "SUCCEEDED",
          automation: {
            id: automationId,
            name: "Daily check",
            projectId,
            deletedAt: null,
            createdByUserId: ownerUserId,
            notificationDestinations: [
              {
                id: destinationId,
                type: "SLACK",
                enabled: true,
                config: {
                  channelId: "C123",
                  channelName: "ops-alerts",
                  isPrivate: false,
                },
              },
            ],
          },
        },
      } as never);

      vi.spyOn(prisma.report, "findFirst").mockResolvedValue({
        id: reportId,
        title: "Ops Report",
        versions: [{ version: 1 }],
      } as never);
      vi.spyOn(prisma, "$queryRaw").mockResolvedValue([
        {
          title: "Main",
          blocks: [
            {
              id: "blk-table",
              schema: "table@1",
              props: {
                columns: ["Model", "Errors"],
                rows: [{ id: "r1", cells: ["gpt-4o", 4] }],
              },
            },
          ],
        },
      ]);

      const sendMessage = vi
        .fn()
        .mockResolvedValue({ messageTs: "1700000000.000200", channel: "C123" });
      const uploadFile = vi.fn().mockResolvedValue({ fileId: "F1" });

      vi.spyOn(SlackService, "getInstance").mockReturnValue({
        getWebClientForProject: vi.fn().mockResolvedValue({}),
        sendMessage,
        uploadFile,
      } as never);

      const updateSpy = vi
        .spyOn(prisma.haloAutomationRunNotification, "update")
        .mockResolvedValue({} as never);

      await deliverAutomationNotification({ projectId, automationRunId });

      // Main message was already sent in the prior attempt, so sendMessage is NOT called again
      expect(sendMessage).not.toHaveBeenCalled();
      expect(uploadFile).toHaveBeenCalledTimes(1);
      expect(updateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "notif-4" },
          data: expect.objectContaining({
            status: "DELIVERED",
            deliveryResults: [
              expect.objectContaining({
                destinationId,
                status: "DELIVERED",
                messageTs: "1700000000.000100",
                uploadedBlockIds: ["blk-table"],
              }),
            ],
          }),
        }),
      );
    });
  });
});

import type { NextApiRequest, NextApiResponse } from "next";
import { createMocks } from "node-mocks-http";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockSendToSlack } = vi.hoisted(() => ({ mockSendToSlack: vi.fn() }));

vi.mock("@/src/features/slack/server/slack-webhook", () => ({
  sendToSlack: mockSendToSlack,
}));

import handler from "@/src/pages/api/feedback";

const post = async (body: Record<string, unknown>) => {
  const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
    method: "POST",
    body,
  });
  await handler(req, res);
  return res.statusCode;
};

describe("POST /api/feedback", () => {
  beforeEach(() => {
    mockSendToSlack.mockReset().mockResolvedValue({ status: 200 });
  });

  it("forwards only the bounded fields older clients send", async () => {
    const status = await post({
      type: "feedback",
      feedback: "x".repeat(100_000),
      url: "https://langfuse.example.com/project/1/traces",
      user: { id: "user-1", email: "user@example.com", organizations: [{}] },
      blocks: [{ type: "section" }],
    });

    expect(status).toBe(200);
    expect(mockSendToSlack).toHaveBeenCalledExactlyOnceWith({
      type: "feedback",
      feedback: "x".repeat(3000),
      url: "https://langfuse.example.com/project/1/traces",
      user: { id: "user-1", email: "user@example.com" },
    });
  });

  it("does not forward a body of another shape", async () => {
    expect(await post({ text: "hello", blocks: [] })).toBe(400);
    expect(mockSendToSlack).not.toHaveBeenCalled();
  });
});

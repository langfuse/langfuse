import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InvalidRequestError, LangfuseNotFoundError } from "@langfuse/shared";
import type * as SharedServer from "@langfuse/shared/src/server";

import { env } from "@/src/env.mjs";
import type { AuthedSession } from "@/src/server/api/trpc";

const { mockRateLimitRequest, mockRecordIncrement } = vi.hoisted(() => ({
  mockRateLimitRequest: vi.fn(),
  mockRecordIncrement: vi.fn(),
}));

vi.mock("@langfuse/shared/src/server", async () => {
  const actual = await vi.importActual<typeof SharedServer>(
    "@langfuse/shared/src/server",
  );
  return {
    ...actual,
    recordIncrement: mockRecordIncrement,
  };
});

vi.mock("@/src/features/public-api/server/RateLimitService", () => ({
  RateLimitService: {
    getInstance: () => ({
      rateLimitRequest: mockRateLimitRequest,
    }),
  },
}));

import { GatewayFeedbackService } from "@/src/features/ai-gateway/server/feedback/gatewayFeedbackService";

type SlackBlock = {
  type?: string;
  text?: { type?: string; text?: string };
  fields?: Array<{ type?: string; text?: string }>;
  elements?: Array<{ type?: string; text?: string }>;
};

const rateLimitOverrides = [
  { resource: "ai-gateway-feedback", points: 50, durationInSec: 86400 },
];

const session = {
  user: {
    id: "user-1",
    email: "alice@example.com",
    organizations: [
      {
        id: "org-1",
        plan: "cloud:pro",
        cloudConfig: { rateLimitOverrides },
      },
    ],
  },
} as unknown as AuthedSession;

describe("GatewayFeedbackService", () => {
  const originalGatewayWebhook = env.LANGFUSE_AI_GATEWAY_FEEDBACK_SLACK_WEBHOOK;
  const originalSharedWebhook = env.LANGFUSE_FEEDBACK_INTAKE_SLACK_WEBHOOK;
  const originalCloudRegion = env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION;

  beforeEach(() => {
    mockRateLimitRequest.mockReset();
    mockRateLimitRequest.mockResolvedValue(undefined);
    mockRecordIncrement.mockReset();
    (env as Record<string, unknown>).NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = "EU";
    (
      env as Record<string, unknown>
    ).LANGFUSE_AI_GATEWAY_FEEDBACK_SLACK_WEBHOOK =
      "https://hooks.slack.com/services/gateway";
    (env as Record<string, unknown>).LANGFUSE_FEEDBACK_INTAKE_SLACK_WEBHOOK =
      "https://hooks.slack.com/services/shared";
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    (
      env as Record<string, unknown>
    ).LANGFUSE_AI_GATEWAY_FEEDBACK_SLACK_WEBHOOK = originalGatewayWebhook;
    (env as Record<string, unknown>).LANGFUSE_FEEDBACK_INTAKE_SLACK_WEBHOOK =
      originalSharedWebhook;
    (env as Record<string, unknown>).NEXT_PUBLIC_LANGFUSE_CLOUD_REGION =
      originalCloudRegion;
  });

  it("delivers gateway feedback to the dedicated webhook tagged as ai-gateway", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("ok", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await new GatewayFeedbackService().submit({
      organizationId: "org-1",
      session,
      topics: ["missing_provider", "guardrails"],
      message: "Please add Fireworks AI.",
      pageSlug: "models",
    });

    expect(result.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(mockRateLimitRequest).toHaveBeenCalledWith(
      {
        orgId: "org-1",
        plan: "cloud:pro",
        rateLimitOverrides,
      },
      "ai-gateway-feedback",
    );
    expect(fetchMock).toHaveBeenCalledWith(
      "https://hooks.slack.com/services/gateway",
      expect.objectContaining({ method: "POST" }),
    );

    const payload = JSON.parse(fetchMock.mock.calls[0][1].body as string) as {
      text: string;
      blocks: SlackBlock[];
    };
    expect(payload.text).toBe(
      `New Langfuse feedback · AI Gateway (Web) · ai-gateway · ${result.id}`,
    );
    const fields = payload.blocks[1]?.fields?.map((f) => f.text);
    expect(fields).toContain("🎯 TARGET:\nai-gateway/models");
    expect(fields).toContain("🧩 TARGET TYPE:\nai-gateway");

    const feedbackBlock = payload.blocks.find(
      (block) =>
        block.type === "section" &&
        block.text?.type === "plain_text" &&
        block.text.text?.includes("Fireworks AI"),
    );
    expect(feedbackBlock?.text?.text).toBe(
      "Missing: Missing a provider, Guardrails\n\nPlease add Fireworks AI.",
    );

    expect(payload.blocks.at(-1)?.elements?.map((e) => e.text)).toEqual([
      `🧾 Receipt: ${result.id}`,
      "🏢 Org: org-1",
      "👤 User: alice@example.com",
    ]);
  });

  it("falls back to LANGFUSE_FEEDBACK_INTAKE_SLACK_WEBHOOK when gateway webhook is unset", async () => {
    (
      env as Record<string, unknown>
    ).LANGFUSE_AI_GATEWAY_FEEDBACK_SLACK_WEBHOOK = undefined;
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("ok", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await new GatewayFeedbackService().submit({
      organizationId: "org-1",
      session,
      topics: ["setup_confusing"],
    });

    expect(fetchMock).toHaveBeenCalledWith(
      "https://hooks.slack.com/services/shared",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("blocks self-hosted and HIPAA deployments without posting to Slack", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    (env as Record<string, unknown>).NEXT_PUBLIC_LANGFUSE_CLOUD_REGION =
      undefined;
    await expect(
      new GatewayFeedbackService().submit({
        organizationId: "org-1",
        session,
        topics: ["something_broken"],
      }),
    ).rejects.toBeInstanceOf(LangfuseNotFoundError);

    (env as Record<string, unknown>).NEXT_PUBLIC_LANGFUSE_CLOUD_REGION =
      "HIPAA";
    await expect(
      new GatewayFeedbackService().submit({
        organizationId: "org-1",
        session,
        topics: ["something_broken"],
      }),
    ).rejects.toBeInstanceOf(LangfuseNotFoundError);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects empty submissions with neither topics nor a note", async () => {
    await expect(
      new GatewayFeedbackService().submit({
        organizationId: "org-1",
        session,
        topics: [],
        message: "   ",
      }),
    ).rejects.toBeInstanceOf(InvalidRequestError);
  });
});

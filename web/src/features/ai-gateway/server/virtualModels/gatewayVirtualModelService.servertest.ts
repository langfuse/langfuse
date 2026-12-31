import type { PrismaClient } from "@langfuse/shared/src/db";
import { decrypt } from "@langfuse/shared/encryption";
import { describe, expect, it, vi } from "vitest";

const { auditLogMock } = vi.hoisted(() => ({
  auditLogMock: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/src/features/audit-logs/auditLog", () => ({
  auditLog: auditLogMock,
}));

import { compileGatewayModelAccessPolicies } from "@/src/features/ai-gateway/fns/compileGatewayModelAccessPolicies";
import { describeGatewayPattern } from "@/src/features/ai-gateway/fns/gatewayPatterns/describeGatewayPattern";
import { toTypedGatewayPattern } from "@/src/features/ai-gateway/fns/gatewayPatterns/toTypedGatewayPattern";
import { getVirtualModelTargetApiFormats } from "@/src/features/ai-gateway/fns/virtualModels/getVirtualModelTargetApiFormats";
import { intersectGatewayApiFormats } from "@/src/features/ai-gateway/fns/virtualModels/intersectGatewayApiFormats";
import { GatewayVirtualModelService } from "@/src/features/ai-gateway/server/virtualModels/gatewayVirtualModelService";
import {
  GatewayVirtualModelConfigSchema,
  GatewayVirtualModelSlugSchema,
  GatewayVirtualModelStepsSchema,
} from "@/src/features/ai-gateway/types/gatewayVirtualModel";

describe("virtual model schemas, API format compatibility, and access policy patterns", () => {
  it("normalizes slug casing and rejects invalid characters", () => {
    expect(GatewayVirtualModelSlugSchema.parse("coding-v2")).toBe("coding-v2");
    expect(GatewayVirtualModelSlugSchema.parse("  Coding-V2 ")).toBe(
      "coding-v2",
    );
    expect(GatewayVirtualModelSlugSchema.safeParse("coding/v2").success).toBe(
      false,
    );
    expect(GatewayVirtualModelSlugSchema.safeParse("-leading").success).toBe(
      false,
    );
  });

  it("enforces max 5 steps, max 5 models per step, and 100% weight sum", () => {
    const valid = GatewayVirtualModelStepsSchema.safeParse([
      {
        strategy: "weighted",
        targets: [
          { connectionId: "conn-1", model: "claude-sonnet-4-5", weight: 70 },
          { connectionId: "conn-2", model: "gpt-5", weight: 30 },
        ],
      },
      {
        strategy: "weighted",
        targets: [{ connectionId: "conn-2", model: "gpt-4.1", weight: 100 }],
      },
    ]);
    expect(valid.success).toBe(true);

    const tooManySteps = GatewayVirtualModelStepsSchema.safeParse(
      Array.from({ length: 6 }, (_, i) => ({
        strategy: "weighted",
        targets: [{ connectionId: "conn-1", model: `m-${i}`, weight: 100 }],
      })),
    );
    expect(tooManySteps.success).toBe(false);

    const tooManyTargets = GatewayVirtualModelStepsSchema.safeParse([
      {
        strategy: "weighted",
        targets: Array.from({ length: 6 }, (_, i) => ({
          connectionId: "conn-1",
          model: `m-${i}`,
          weight: i === 0 ? 50 : 10,
        })),
      },
    ]);
    expect(tooManyTargets.success).toBe(false);

    const badWeights = GatewayVirtualModelStepsSchema.safeParse([
      {
        strategy: "weighted",
        targets: [
          { connectionId: "conn-1", model: "gpt-5", weight: 60 },
          { connectionId: "conn-2", model: "gpt-4.1", weight: 30 },
        ],
      },
    ]);
    expect(badWeights.success).toBe(false);

    const duplicateTarget = GatewayVirtualModelStepsSchema.safeParse([
      {
        strategy: "weighted",
        targets: [
          { connectionId: "conn-1", model: "gpt-5", weight: 50 },
          { connectionId: "conn-1", model: "gpt-5", weight: 50 },
        ],
      },
    ]);
    expect(duplicateTarget.success).toBe(false);
  });

  it("computes shared API formats and rejects incompatible targets on create", async () => {
    expect(
      intersectGatewayApiFormats([
        getVirtualModelTargetApiFormats("OPENAI", "gpt-5"),
        getVirtualModelTargetApiFormats(
          "OPENROUTER",
          "anthropic/claude-sonnet-4-5",
        ),
      ]),
    ).toEqual(["openai.responses", "openai.chat-completions"]);

    expect(
      intersectGatewayApiFormats([
        getVirtualModelTargetApiFormats("ANTHROPIC", "claude-sonnet-4-5"),
        getVirtualModelTargetApiFormats(
          "BEDROCK",
          "us.anthropic.claude-sonnet-4-5",
        ),
      ]),
    ).toEqual(["anthropic.messages"]);

    expect(
      intersectGatewayApiFormats([
        getVirtualModelTargetApiFormats("OPENAI", "gpt-5"),
        getVirtualModelTargetApiFormats("ANTHROPIC", "claude-sonnet-4-5"),
      ]),
    ).toEqual([]);

    expect(
      intersectGatewayApiFormats([
        getVirtualModelTargetApiFormats("OPENAI", "gpt-5"),
        getVirtualModelTargetApiFormats("OPENAI", "text-embedding-3-small"),
      ]),
    ).toEqual([]);

    const prisma = {
      gatewayVirtualModel: {
        count: vi.fn().mockResolvedValue(0),
      },
      gatewayAiConnection: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: "conn-openai",
            name: "openai",
            provider: "OPENAI",
            status: "ENABLED",
          },
          {
            id: "conn-anthropic",
            name: "anthropic",
            provider: "ANTHROPIC",
            status: "ENABLED",
          },
        ]),
      },
    } as unknown as PrismaClient;

    await expect(
      new GatewayVirtualModelService(prisma).create({
        organizationId: "org-1",
        slug: "mixed-incompatible",
        steps: [
          {
            strategy: "weighted",
            targets: [
              { connectionId: "conn-openai", model: "gpt-5", weight: 50 },
              {
                connectionId: "conn-anthropic",
                model: "claude-sonnet-4-5",
                weight: 50,
              },
            ],
          },
        ],
        session: { user: { id: "user-1" } } as never,
      }),
    ).rejects.toMatchObject({
      httpCode: 400,
      message:
        "All models in a virtual model must support at least one common API format",
    });
  });

  it("matches route:* and route:<slug> in model access policies and pattern helpers", () => {
    expect(toTypedGatewayPattern("route:coding-v2")).toBe("route:coding-v2");
    expect(toTypedGatewayPattern("-route:coding-v2")).toBe("-route:coding-v2");
    const modelDescribeOpts = {
      itemSingular: "model",
      itemPlural: "models",
      sourceSingular: "connection",
      supportVirtualModels: true,
    };
    expect(describeGatewayPattern("route:*", modelDescribeOpts)).toBe(
      "Include all virtual models",
    );
    expect(describeGatewayPattern("-route:coding-v2", modelDescribeOpts)).toBe(
      "Exclude virtual model route:coding-v2",
    );

    const matcher = compileGatewayModelAccessPolicies([
      {
        allowedModels: ["route:*", "-route:private"],
        onlyPricedModels: false,
      },
    ]);
    expect(matcher.evaluate("route:coding-v2")).toBe("allowed");
    expect(matcher.evaluate("route:private")).toBe("denied");
    expect(matcher.evaluate("openai:gpt-5")).toBe("denied");
  });

  it("rejects forbidden headers, reserved parameter keys, and out-of-range reliability bounds", () => {
    expect(
      GatewayVirtualModelConfigSchema.safeParse({
        overrideParams: {
          max_tokens: 4096,
          output_config: { effort: "medium" },
        },
        dropParams: ["thinking", "service_tier"],
        timeoutMs: 15_000,
        retries: 2,
        headers: {
          set: {
            "anthropic-beta": { secret: false, value: "context-1m-2025-08-07" },
            "x-tenant-token": { secret: true, value: "super-secret" },
          },
          remove: ["x-legacy"],
        },
      }).success,
    ).toBe(true);

    // Representative forbidden headers: exact match (mixed case), prefix matches, and hop-by-hop.
    for (const forbidden of [
      "Authorization",
      "x-amz-security-token",
      "x-langfuse-trace-id",
      "host",
    ]) {
      expect(
        GatewayVirtualModelConfigSchema.safeParse({
          headers: { set: { [forbidden]: { secret: false, value: "x" } } },
        }).success,
      ).toBe(false);
      expect(
        GatewayVirtualModelConfigSchema.safeParse({
          headers: { remove: [forbidden] },
        }).success,
      ).toBe(false);
    }

    for (const invalid of [
      {
        headers: {
          set: { "x-custom": { secret: false, value: "bad\r\nvalue" } },
        },
      },
      {
        headers: {
          set: {
            "x-team": { secret: false, value: "a" },
            "X-Team": { secret: false, value: "b" },
          },
        },
      },
      { overrideParams: { model: "other" } },
      { overrideParams: { constructor: "bad" } },
      { overrideParams: { "output_config.effort": "medium" } },
      { dropParams: ["stream"] },
      { dropParams: ["__proto__"] },
      { dropParams: ["tools[*].function.strict"] },
      { timeoutMs: 500 },
      { retries: 4 },
    ]) {
      expect(GatewayVirtualModelConfigSchema.safeParse(invalid).success).toBe(
        false,
      );
    }
  });

  it("normalizes target configs via Zod and rejects virtual models exceeding the aggregate size cap", async () => {
    expect(
      GatewayVirtualModelConfigSchema.parse({
        dropParams: [" thinking ", "thinking", "output_config"],
        retries: 0,
        headers: {
          set: {
            "Anthropic-Beta": {
              secret: false,
              value: "context-1m-2025-08-07",
            },
          },
          remove: [" X-Legacy "],
        },
      }),
    ).toEqual({
      dropParams: ["thinking", "output_config"],
      headers: {
        set: {
          "anthropic-beta": { secret: false, value: "context-1m-2025-08-07" },
        },
        remove: ["x-legacy"],
      },
    });

    const prisma = {
      gatewayVirtualModel: { count: vi.fn().mockResolvedValue(0) },
      gatewayAiConnection: { findMany: vi.fn().mockResolvedValue([]) },
    } as unknown as PrismaClient;

    // 10 targets each carrying ~14 KB of overrideParams = ~140 KB > 128 KiB cap.
    const largeValue = "a".repeat(14_000);
    const steps = Array.from({ length: 5 }, () => ({
      strategy: "weighted" as const,
      targets: [
        {
          connectionId: "conn-1",
          model: "gpt-5",
          weight: 50,
          config: { overrideParams: { big: largeValue } },
        },
        {
          connectionId: "conn-2",
          model: "gpt-4.1",
          weight: 50,
          config: { overrideParams: { big: largeValue } },
        },
      ],
    }));

    await expect(
      new GatewayVirtualModelService(prisma).create({
        organizationId: "org-1",
        slug: "oversized-config",
        steps,
        session: { user: { id: "user-1" } } as never,
      }),
    ).rejects.toMatchObject({
      httpCode: 400,
      message: expect.stringContaining(
        "Combined request configuration across all targets must be at most",
      ),
    });
  });

  it("encrypts secret headers on write, redacts them on read/list, and only preserves them for the same destination", async () => {
    let persistedSteps: unknown;
    const now = new Date();
    const session = { user: { id: "user-1", role: "OWNER" } } as never;
    const makeRow = (slug = "with-secret-header") => ({
      id: "vm-secret-1",
      organizationId: "org-1",
      slug,
      steps: persistedSteps,
      createdBy: "user-1",
      createdAt: now,
      updatedAt: now,
    });
    const stepWith = (
      set: Record<string, { secret: boolean; value: string }>,
      opts?: { id?: string; model?: string },
    ) => ({
      strategy: "weighted" as const,
      targets: [
        {
          ...(opts?.id ? { id: opts.id } : {}),
          connectionId: "conn-openai",
          model: opts?.model ?? "gpt-5",
          weight: 100,
          config: { headers: { set } },
        },
      ],
    });

    const prisma = {
      gatewayVirtualModel: {
        count: vi.fn().mockResolvedValue(0),
        create: vi.fn().mockImplementation(async ({ data }) => {
          persistedSteps = data.steps;
          return makeRow(data.slug);
        }),
        findFirst: vi.fn().mockImplementation(async () => makeRow()),
        update: vi.fn().mockImplementation(async ({ data }) => {
          persistedSteps = data.steps;
          return makeRow(data.slug);
        }),
        findMany: vi.fn().mockImplementation(async () => [makeRow()]),
      },
      gatewayAiConnection: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: "conn-openai",
            name: "openai",
            provider: "OPENAI",
            status: "ENABLED",
          },
        ]),
      },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
    } as unknown as PrismaClient;

    type StoredSteps = Array<{
      targets: Array<{
        config?: {
          headers?: {
            set?: Record<string, { secret: boolean; value: string }>;
          };
        };
      }>;
    }>;

    const service = new GatewayVirtualModelService(prisma);
    const created = await service.create({
      organizationId: "org-1",
      slug: "with-secret-header",
      steps: [
        stepWith({
          "X-Secret-Tag": { secret: true, value: "top-secret-42" },
          "X-Plain-Tag": { secret: false, value: "visible" },
        }),
        stepWith({
          "X-Secret-Tag": { secret: true, value: "fallback-secret-99" },
        }),
      ],
      session,
    });

    const storedSteps = persistedSteps as StoredSteps;
    const primaryCipher =
      storedSteps[0]!.targets[0]!.config!.headers!.set!["x-secret-tag"]!.value;
    const fallbackCipher =
      storedSteps[1]!.targets[0]!.config!.headers!.set!["x-secret-tag"]!.value;

    // Encrypted at rest, decrypts cleanly, and never leaks into audit logs, create, or list.
    expect(primaryCipher).not.toBe("top-secret-42");
    expect(decrypt(primaryCipher)).toBe("top-secret-42");
    expect(decrypt(fallbackCipher)).toBe("fallback-secret-99");
    const auditPayload = JSON.stringify(auditLogMock.mock.calls);
    for (const sensitive of [
      "top-secret-42",
      "fallback-secret-99",
      primaryCipher,
    ]) {
      expect(auditPayload).not.toContain(sensitive);
    }

    const expectedRedacted = {
      "x-secret-tag": { secret: true, value: "" },
      "x-plain-tag": { secret: false, value: "visible" },
    };
    expect(created.steps[0]?.targets[0]?.config?.headers?.set).toEqual(
      expectedRedacted,
    );
    const listed = await service.list({
      organizationId: "org-1",
      page: 0,
      limit: 10,
    });
    expect(
      listed.virtualModels[0]?.steps[0]?.targets[0]?.config?.headers?.set,
    ).toEqual(expectedRedacted);

    // Reordering and deleting steps preserves each target's own ciphertext via stable target id.
    const primaryId = created.steps[0]!.targets[0]!.id!;
    const fallbackId = created.steps[1]!.targets[0]!.id!;
    expect(primaryId).not.toBe(fallbackId);

    await service.update({
      organizationId: "org-1",
      id: "vm-secret-1",
      slug: "with-secret-header",
      steps: [
        stepWith(
          { "x-secret-tag": { secret: true, value: "" } },
          { id: fallbackId },
        ),
        stepWith(
          {
            "x-secret-tag": { secret: true, value: "" },
            "x-plain-tag": { secret: false, value: "updated" },
          },
          { id: primaryId },
        ),
      ],
      session,
    });
    expect(
      (persistedSteps as StoredSteps)[0]?.targets[0]?.config?.headers?.set?.[
        "x-secret-tag"
      ]?.value,
    ).toBe(fallbackCipher);
    expect(
      (persistedSteps as StoredSteps)[1]?.targets[0]?.config?.headers?.set?.[
        "x-secret-tag"
      ]?.value,
    ).toBe(primaryCipher);

    await service.update({
      organizationId: "org-1",
      id: "vm-secret-1",
      slug: "with-secret-header",
      steps: [
        stepWith(
          { "x-secret-tag": { secret: true, value: "" } },
          { id: primaryId },
        ),
      ],
      session,
    });
    expect(
      (persistedSteps as StoredSteps)[0]?.targets[0]?.config?.headers?.set?.[
        "x-secret-tag"
      ]?.value,
    ).toBe(primaryCipher);

    // Repointing to a different model refuses to silently carry over the secret.
    await expect(
      service.update({
        organizationId: "org-1",
        id: "vm-secret-1",
        slug: "with-secret-header",
        steps: [
          stepWith(
            { "x-secret-tag": { secret: true, value: "" } },
            { id: primaryId, model: "gpt-4.1" },
          ),
        ],
        session,
      }),
    ).rejects.toMatchObject({
      httpCode: 400,
      message: 'Secret header "x-secret-tag" requires a value',
    });
  });
});

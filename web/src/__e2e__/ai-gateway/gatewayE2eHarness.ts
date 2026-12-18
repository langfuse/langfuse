import { testFeatureFlags } from "@/src/__tests__/fixtures/feature-flags";
import { type ChildProcess, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { Session } from "next-auth";
import { afterAll, beforeAll, expect } from "vitest";
import waitForExpect from "wait-for-expect";
import { z } from "zod/v4";
import { encrypt } from "@langfuse/shared/encryption";

import { env } from "@/src/env.mjs";
import { $root } from "@/src/pages/api/public/otel/otlp-proto/generated/root";
import { EXTERNAL_GUARDRAIL_PROVIDERS } from "@/src/features/ai-gateway/server/guardrails/externalGuardrailProviders";
import type {
  GatewayApiFormat,
  GatewayProviderName,
} from "@/src/features/ai-gateway/server/provider/registry";
import { GatewayModelCatalogService } from "@/src/features/ai-gateway/server/provider/models/gatewayModelCatalogService";
import type { ModelDiscoveryError } from "@/src/features/ai-gateway/server/provider/models/types";
import type {
  GatewayDecisionModelGuardrailConfig,
  GatewayGuardrailPreset,
} from "@/src/features/ai-gateway/types/gatewayGuardrail";

import { appRouter } from "@/src/server/api/root";
import { createInnerTRPCContext } from "@/src/server/api/trpc";
import { signHmacSha256 } from "@/src/server/utils/hmac";
import {
  AI_GATEWAY_GUARDRAIL_METADATA_PREFIX,
  AI_GATEWAY_GUARDRAILS_OUTCOME_METADATA_KEY,
} from "@langfuse/shared";
import {
  GatewayConnectionStatus,
  GatewayIngestionMode,
  prisma,
  Role,
} from "@langfuse/shared/src/db";
import {
  getObservationByIdFromEventsTable,
  getTraceByIdFromEventsTable,
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  queryClickhouse,
  redis,
  UsageDetails,
} from "@langfuse/shared/src/server";
import { createSession } from "@/src/__tests__/fixtures/session-factory";

export const BASE_URL = (
  process.env.LANGFUSE_AI_GATEWAY_E2E_BASE_URL ?? "http://localhost:3000"
).replace(/\/$/, "");
export const ORGANIZATION_ID =
  process.env.LANGFUSE_AI_GATEWAY_E2E_ORGANIZATION_ID ?? "seed-org-id";
const PROJECT_ID_OVERRIDE = process.env.LANGFUSE_AI_GATEWAY_E2E_PROJECT_ID;
const DEFAULT_PROJECT_ID = "7a88fb47-b4e2-43b8-a06c-a5ce950dc53a";
const RESOLVE_PATH = "/api/internal/ai-gateway/v1/resolve";
export const TEST_TIMEOUT_MS = 120_000;
export const COMPLETION_TIMEOUT_MS = 180_000;
export const POLL_INTERVAL_MS = 200;

// Chat completions has no separate models route; the OpenAI route lists the
// responses catalog.
const OPENAI_MODELS_PATH = "/openai/v1/models";
const ANTHROPIC_MODELS_PATH = "/anthropic/v1/models";

// Live provider model listings intermittently stall or fail; retry those
// outcomes so one slow listing does not fail a whole provider suite.
const TRANSIENT_RETRY_DELAYS_MS = [2_000, 5_000];
const TRANSIENT_DISCOVERY_ERRORS = new Set<ModelDiscoveryError>([
  "provider_error",
  "timeout",
]);

const openAiModelListSchema = z
  .object({
    object: z.literal("list"),
    data: z
      .array(
        z
          .object({
            id: z.string().min(1),
            object: z.literal("model"),
            created: z.number().int().nonnegative(),
            owned_by: z.literal("openai"),
          })
          .strict(),
      )
      .min(1),
  })
  .strict();

const anthropicModelListSchema = z
  .object({
    data: z
      .array(
        z
          .object({
            type: z.literal("model"),
            id: z.string().min(1),
            display_name: z.string().min(1),
            created_at: z.iso.datetime(),
          })
          .strict(),
      )
      .min(1),
    has_more: z.literal(false),
    first_id: z.string().min(1),
    last_id: z.string().min(1),
  })
  .strict();

// The Anthropic route reports the gateway's `gateway_unavailable` 503 as
// Anthropic's `overloaded_error` type, without a code.
const gatewayUnavailableSchema = z.object({
  error: z.union([
    z.object({ code: z.literal("gateway_unavailable") }),
    z.object({ type: z.literal("overloaded_error") }),
  ]),
});

type Admin = Awaited<ReturnType<typeof createGatewayAdmin>>;
type CreateConnectionInput = Parameters<
  Admin["caller"]["aiGateway"]["createConnection"]
>[0];
type GatewayKeySpendLimit = Parameters<
  Admin["caller"]["aiGateway"]["createApiKey"]
>[0]["spendLimit"];

type GatewayKeyGuardrailScope =
  | "LAST_TURN"
  | "ENTIRE_INPUT"
  | "OUTPUT"
  | "LAST_TURN_AND_OUTPUT"
  | "ENTIRE_INPUT_AND_OUTPUT";

type GatewayKeyGuardrail =
  | {
      action: "BLOCK" | "LOG" | "REDACT";
      scope?: GatewayKeyGuardrailScope;
      redactionLabel?: string;
      presets?: GatewayGuardrailPreset[];
      containsWords?: string[];
    }
  | {
      type: "OPENAI_MODERATION" | "LAKERA";
      action: "BLOCK" | "LOG";
      scope?: GatewayKeyGuardrailScope;
      config: Record<string, string>;
      apiKey: string;
    }
  | {
      type: "BEDROCK";
      action: "ENFORCE" | "LOG";
      scope?: GatewayKeyGuardrailScope;
      config: Record<string, string>;
      apiKey: string;
    }
  | {
      /** A decision-model guardrail backed by an existing gateway connection. */
      type: "DECISION_MODEL";
      action: "BLOCK" | "LOG";
      scope?: GatewayKeyGuardrailScope;
      config: GatewayDecisionModelGuardrailConfig;
    };

export const REDACT_REQUEST_EMAIL = "alice@example.com";
const REDACT_REQUEST_LABEL = "[EMAIL]";
const REDACT_RESPONSE_TOKEN = "SECRET_OUTPUT_TOKEN";
const REDACT_RESPONSE_LABEL = "[REDACTED_OUT]";
export const REDACT_STREAM_PROMPT = `My email is ${REDACT_REQUEST_EMAIL}. Reply ONLY with the exact token ${REDACT_RESPONSE_TOKEN} and nothing else.`;

type ConnectionSpec = Omit<CreateConnectionInput, "orgId" | "name"> & {
  /** Provider model ids the suite calls. Connections whose key may not list models get them as custom models. */
  models: string[];
};

type CompletionRequest = {
  secretKey: string;
  apiFormat: GatewayApiFormat;
  path: string;
  body: Record<string, unknown>;
  headers?: Record<string, string>;
  /** The model the request addresses on the connection. */
  providerModel: string;
  /**
   * The model the provider reports, when it names it differently from
   * `providerModel`; a dated snapshot of it also matches.
   */
  responseModel?: string;
};

type GatewayE2eSuite = {
  admin: Admin;
  gatewayBaseUrl: string;
  projectId: string;
  connection: { id: string; name: string; provider: GatewayProviderName };
};

type ConnectionSnapshot = {
  id: string;
  status: GatewayConnectionStatus;
  updatedAt: Date;
};

type GatewayConfigSnapshot = {
  defaultIngestionProjectId: string | null;
  ingestionMode: GatewayIngestionMode;
  updatedAt: Date;
};

const suite = {} as GatewayE2eSuite;
let stopGateway = async () => {};
let gatewayConfigSnapshot: GatewayConfigSnapshot | null = null;
let gatewayConfigPrepared = false;
let connectionSnapshots: ConnectionSnapshot[] = [];
let createdConnectionId: string | null = null;
const apiKeyIds = new Set<string>();
const guardrailIds = new Set<string>();
const originalAllowlist = [
  ...env.LANGFUSE_AI_GATEWAY_ORGANIZATION_ID_ALLOWLIST,
];

/**
 * Starts a local gateway against the running Langfuse stack and adds the
 * provider connection under test as the organization's only enabled
 * connection. Everything is restored after the suite.
 */
export function setUpGatewayE2e(
  connectionSpec?: () => ConnectionSpec,
  options?: { gatewayEnv?: Record<string, string> },
): GatewayE2eSuite {
  beforeAll(async () => {
    assertLocalTestTarget();

    if (!env.LANGFUSE_AI_GATEWAY_SERVICE_KEY) {
      throw new Error(
        "Set LANGFUSE_AI_GATEWAY_SERVICE_KEY in .env and restart the web server before running the gateway E2E suite.",
      );
    }
    const spec = connectionSpec?.();

    const health = await fetch(`${BASE_URL}/api/public/health`);
    if (!health.ok) {
      throw new Error(
        `Langfuse is not healthy at ${BASE_URL}. Start the local web and worker stack before running the gateway E2E suite.`,
      );
    }

    const config = await prisma.gatewayConfig.findUnique({
      where: { organizationId: ORGANIZATION_ID },
    });
    gatewayConfigSnapshot = config
      ? {
          defaultIngestionProjectId: config.defaultIngestionProjectId,
          ingestionMode: config.ingestionMode,
          updatedAt: config.updatedAt,
        }
      : null;
    const projectId =
      PROJECT_ID_OVERRIDE ??
      config?.defaultIngestionProjectId ??
      DEFAULT_PROJECT_ID;
    const project = await prisma.project.findFirst({
      where: {
        id: projectId,
        orgId: ORGANIZATION_ID,
        deletedAt: null,
      },
      select: { id: true },
    });
    if (!project) {
      throw new Error(
        `Set LANGFUSE_AI_GATEWAY_E2E_PROJECT_ID to an active project in organization ${ORGANIZATION_ID}.`,
      );
    }
    suite.projectId = project.id;
    await prisma.gatewayConfig.upsert({
      where: { organizationId: ORGANIZATION_ID },
      create: {
        organizationId: ORGANIZATION_ID,
        defaultIngestionProjectId: suite.projectId,
        ingestionMode: GatewayIngestionMode.FULL,
      },
      update: {
        defaultIngestionProjectId: suite.projectId,
        ingestionMode: GatewayIngestionMode.FULL,
      },
    });
    gatewayConfigPrepared = true;

    connectionSnapshots = await prisma.gatewayAiConnection.findMany({
      where: { organizationId: ORGANIZATION_ID },
      select: { id: true, status: true, updatedAt: true },
    });

    if (
      !env.LANGFUSE_AI_GATEWAY_ORGANIZATION_ID_ALLOWLIST.includes(
        ORGANIZATION_ID,
      )
    ) {
      env.LANGFUSE_AI_GATEWAY_ORGANIZATION_ID_ALLOWLIST.push(ORGANIZATION_ID);
    }
    suite.admin = await createGatewayAdmin();
    if (spec) {
      suite.connection = await addProviderConnection(spec);
    }
    const gateway = await startGatewayProcess(options?.gatewayEnv);
    suite.gatewayBaseUrl = gateway.url;
    stopGateway = gateway.stop;
  }, TEST_TIMEOUT_MS);

  afterAll(async () => {
    try {
      await stopGateway();
    } finally {
      try {
        await cleanUpTestArtifacts();
      } finally {
        try {
          await restoreProviderConnections();
        } finally {
          try {
            await restoreGatewayConfig();
          } finally {
            env.LANGFUSE_AI_GATEWAY_ORGANIZATION_ID_ALLOWLIST.splice(
              0,
              env.LANGFUSE_AI_GATEWAY_ORGANIZATION_ID_ALLOWLIST.length,
              ...originalAllowlist,
            );
          }
        }
      }
    }
  }, 50_000);

  return suite;
}

/** Outside CI, a provider suite without its credentials is skipped rather than failed. */
export function missingLocalEnv(...names: string[]) {
  return !process.env.CI && names.some((name) => !process.env[name]);
}

export function requiredEnv(name: string) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Set ${name} to run this provider's gateway E2E suite.`);
  }
  return value;
}

export async function withGatewayApiKey(
  apiFormat: GatewayApiFormat,
  run: (key: {
    secretKey: string;
    id: string;
    /** Ids of `options.guardrails`, in order. */
    guardrailIds: string[];
  }) => Promise<void>,
  options: {
    spendLimit?: GatewayKeySpendLimit;
    /** Assigned to the key only; there are no guardrail routes yet, so rows are written directly. */
    guardrails?: GatewayKeyGuardrail[];
  } = {},
) {
  const provider =
    (suite.connection as { provider?: GatewayProviderName } | undefined)
      ?.provider ?? "mcp";
  const gatewayKey = await suite.admin.caller.aiGateway.createApiKey({
    orgId: ORGANIZATION_ID,
    name: `Gateway E2E ${provider} ${apiFormat}`,
    metadata: {
      test: true,
      provider,
      apiFormat,
    },
    spendLimit: options.spendLimit,
  });
  apiKeyIds.add(gatewayKey.id);
  const keyGuardrailIds: string[] = [];

  try {
    for (const guardrail of options.guardrails ?? []) {
      const { id } = await prisma.gatewayGuardrail.create({
        data: {
          organizationId: ORGANIZATION_ID,
          name: `e2e-${guardrail.action.toLowerCase()}-${randomBytes(3).toString("hex")}`,
          action: guardrail.action,
          scope: guardrail.scope ?? "LAST_TURN",
          ...("type" in guardrail
            ? {
                type: guardrail.type,
                config: guardrail.config,
                ...("apiKey" in guardrail
                  ? {
                      encryptedCredential: encrypt(
                        EXTERNAL_GUARDRAIL_PROVIDERS[
                          guardrail.type
                        ].encodeCredential(guardrail.apiKey),
                      ),
                    }
                  : {}),
              }
            : {
                redactionLabel: guardrail.redactionLabel,
                config: {
                  presets: guardrail.presets ?? [],
                  containsWords: guardrail.containsWords ?? [],
                },
              }),
          assignments: {
            create: {
              organizationId: ORGANIZATION_ID,
              scope: "API_KEY",
              apiKeyId: gatewayKey.id,
            },
          },
        },
        select: { id: true },
      });
      guardrailIds.add(id);
      keyGuardrailIds.push(id);
    }
    const listedKeys = await suite.admin.caller.aiGateway.listApiKeys({
      orgId: ORGANIZATION_ID,
    });
    expect(
      listedKeys.data.some(({ apiKey }) => apiKey.id === gatewayKey.id),
    ).toBe(true);

    await run({
      secretKey: gatewayKey.secretKey,
      id: gatewayKey.id,
      guardrailIds: keyGuardrailIds,
    });
  } finally {
    if (keyGuardrailIds.length > 0) {
      await prisma.gatewayGuardrail.deleteMany({
        where: { id: { in: keyGuardrailIds } },
      });
      keyGuardrailIds.forEach((id) => guardrailIds.delete(id));
    }
    await suite.admin.caller.aiGateway.revokeApiKey({
      orgId: ORGANIZATION_ID,
      id: gatewayKey.id,
    });
    apiKeyIds.delete(gatewayKey.id);
  }
}

/** Lists the gateway catalog of the route serving `apiFormat`. */
export async function listGatewayModelIds(
  secretKey: string,
  apiFormat: GatewayApiFormat,
) {
  const requestPath =
    apiFormat === "anthropic.messages"
      ? ANTHROPIC_MODELS_PATH
      : OPENAI_MODELS_PATH;
  const response = await retryTransient(
    () =>
      fetch(`${suite.gatewayBaseUrl}${requestPath}`, {
        headers: { Authorization: `Bearer ${secretKey}` },
      }),
    isGatewayUnavailable,
  );
  const body = await readJsonResponse(response, 200, requestPath);
  if (requestPath === OPENAI_MODELS_PATH) {
    return openAiModelListSchema.parse(body).data.map(({ id }) => id);
  }
  const models = anthropicModelListSchema.parse(body);
  expect(models.first_id).toBe(models.data[0]?.id);
  expect(models.last_id).toBe(models.data.at(-1)?.id);
  return models.data.map(({ id }) => id);
}

/** The gateway slug of a provider model on the connection under test. */
export function gatewayModelSlug(providerModel: string) {
  return `${suite.connection.name}:${providerModel}`;
}

/** A Chat Completions call of `providerModel` addressed by its gateway slug. */
export function chatCompletionRequest(providerModel: string) {
  return {
    apiFormat: "openai.chat-completions",
    path: "/openai/v1/chat/completions",
    body: {
      model: gatewayModelSlug(providerModel),
      messages: [{ role: "user", content: "Reply with the word hello." }],
    },
    providerModel,
  } as const;
}

/**
 * Sends a benign and a flagged Chat Completions request of `providerModel`
 * through a key with one external BLOCK guardrail: the benign one completes and
 * is ingested, the flagged one is refused before it reaches the provider.
 */
export async function expectExternalGuardrailBlocks(input: {
  providerModel: string;
  guardrail: Extract<GatewayKeyGuardrail, { type: string }>;
  benignPrompt: string;
  flaggedPrompt: string;
}) {
  const request = chatCompletionRequest(input.providerModel);
  const withPrompt = (content: string) => ({
    ...request.body,
    messages: [{ role: "user", content }],
  });
  await withGatewayApiKey(
    request.apiFormat,
    async ({ secretKey }) => {
      await completeAndExpectIngested({
        ...request,
        body: withPrompt(input.benignPrompt),
        secretKey,
      });

      const blocked = await fetch(`${suite.gatewayBaseUrl}${request.path}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${secretKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(withPrompt(input.flaggedPrompt)),
      });
      await expectGatewayError(blocked, 400, {
        error: {
          message: expect.stringContaining("Request blocked by guardrail"),
          type: "invalid_request_error",
          code: "guardrail_blocked",
        },
      });
    },
    { guardrails: [input.guardrail] },
  );
}

/**
 * Sends a Chat Completions request containing `sensitiveText` through a key
 * with one external ENFORCE guardrail that masks input, verifying the request
 * succeeds and Langfuse ingests only the redacted prompt and redact metadata.
 */
export async function expectExternalGuardrailRedacts(input: {
  providerModel: string;
  guardrail: Extract<GatewayKeyGuardrail, { type: "BEDROCK" }>;
  prompt: string;
  sensitiveText: string;
  expectedReplacement: string;
}) {
  const request = chatCompletionRequest(input.providerModel);
  await withGatewayApiKey(
    request.apiFormat,
    async ({ secretKey, guardrailIds: [guardrailId] }) => {
      const { traceId, observationId } = await completeAndExpectIngested({
        ...request,
        body: {
          ...request.body,
          messages: [{ role: "user", content: input.prompt }],
        },
        secretKey,
      });
      const observation = await getObservationByIdFromEventsTable({
        id: observationId,
        projectId: suite.projectId,
        traceId,
        fetchWithInputOutput: true,
      });
      expect(observation?.level).toBe("WARNING");
      const inputJson = JSON.stringify(observation?.input);
      expect(inputJson).toContain(input.expectedReplacement);
      expect(inputJson).not.toContain(input.sensitiveText);
      expect(observation?.metadata).toMatchObject({
        [AI_GATEWAY_GUARDRAILS_OUTCOME_METADATA_KEY]: "redact",
        [`${AI_GATEWAY_GUARDRAIL_METADATA_PREFIX}${guardrailId}`]: "redact",
      });
    },
    { guardrails: [input.guardrail] },
  );
}

/** Checks the gateway lists `providerModel`, then completes it as `completeAndExpectIngested` does. */
export async function expectListedAndIngested(
  input: Omit<CompletionRequest, "secretKey">,
) {
  await withGatewayApiKey(input.apiFormat, async ({ secretKey }) => {
    const listed = await listGatewayModelIds(secretKey, input.apiFormat);
    expect(listed, listed.join("\n")).toContain(
      gatewayModelSlug(input.providerModel),
    );
    await completeAndExpectIngested({ ...input, secretKey });
  });
}

/**
 * Sends one request through the gateway, then waits until Langfuse stored its
 * observation with the provider's model, usage and a computed cost.
 */
export async function completeAndExpectIngested(input: CompletionRequest) {
  const { apiFormat, providerModel } = input;
  const response = await fetch(`${suite.gatewayBaseUrl}${input.path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${input.secretKey}`,
      "Content-Type": "application/json",
      ...input.headers,
    },
    body: JSON.stringify(input.body),
  });
  const text = await response.text();
  expect(response.status, text).toBe(200);
  const payload = JSON.parse(text) as { model?: string; usage?: unknown };
  expectRequestedProviderModel(
    payload.model,
    input.responseModel ?? providerModel,
  );
  expect(payload.model).not.toContain(`${suite.connection.name}:`);
  const expectedUsage = expectedProvidedUsage(apiFormat, payload.usage);

  const traceId = response.headers.get("langfuse-trace-id");
  const observationId = response.headers.get("langfuse-observation-id");
  expect(traceId).toMatch(/^[0-9a-f]{32}$/);
  expect(observationId).toMatch(/^[0-9a-f]{16}$/);

  await waitForExpect(
    async () => {
      const observation = await getObservationByIdFromEventsTable({
        id: observationId!,
        projectId: suite.projectId,
        traceId: traceId!,
      });
      if (!observation) {
        throw new Error(`Observation ${observationId} was not found`);
      }
      expect(observation.projectId).toBe(suite.projectId);
      expect(observation.traceId).toBe(traceId);
      expect(observation.type).toBe(
        apiFormat === "openai.embeddings" ? "EMBEDDING" : "GENERATION",
      );
      expect(observation.model).toBe(payload.model);
      expect(observation.providedUsageDetails).toEqual(expectedUsage);
      if (apiFormat === "openai.embeddings") {
        expect(observation.usageDetails.total).toBe(expectedUsage.input);
      }
      expect(
        observation.totalCost,
        `no cost for ${observation.model}: ${JSON.stringify(observation.costDetails)}`,
      ).toBeGreaterThan(0);
      await expectStoredInOneProject({
        observationId: observationId!,
        traceId: traceId!,
      });
    },
    90_000,
    POLL_INTERVAL_MS,
  );
  return { traceId: traceId!, observationId: observationId! };
}

/**
 * Runs one streaming request with internal regex REDACT guardrails covering
 * both the request (email preset) and the SSE response (contains word), then
 * verifies the delivered SSE stream and ingested ClickHouse observation contain
 * only the redacted labels and record cost + both guardrail metadata keys.
 */
export async function expectRedactedStreamingCompletion(input: {
  apiFormat: GatewayApiFormat;
  path: string;
  body: Record<string, unknown>;
  headers?: Record<string, string>;
}) {
  await withGatewayApiKey(
    input.apiFormat,
    async ({
      secretKey,
      guardrailIds: [inputGuardrailId, outputGuardrailId],
    }) => {
      const response = await fetch(`${suite.gatewayBaseUrl}${input.path}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${secretKey}`,
          "Content-Type": "application/json",
          ...input.headers,
        },
        body: JSON.stringify(input.body),
      });
      const text = await response.text();
      expect(response.status, text).toBe(200);
      expect(response.headers.get("content-type")).toMatch(
        /text\/event-stream/i,
      );
      expect(text).toContain(REDACT_RESPONSE_LABEL);
      expect(text).not.toContain(REDACT_RESPONSE_TOKEN);
      expect(text).not.toContain(REDACT_REQUEST_EMAIL);

      const traceId = response.headers.get("langfuse-trace-id");
      const observationId = response.headers.get("langfuse-observation-id");
      expect(traceId).toMatch(/^[0-9a-f]{32}$/);
      expect(observationId).toMatch(/^[0-9a-f]{16}$/);

      await waitForExpect(
        async () => {
          const observation = await getObservationByIdFromEventsTable({
            id: observationId!,
            projectId: suite.projectId,
            traceId: traceId!,
            fetchWithInputOutput: true,
          });
          if (!observation) {
            throw new Error(`Observation ${observationId} was not found`);
          }
          expect(observation.level).toBe("WARNING");
          expect(observation.statusMessage).toBe(
            "Request and response matched a guardrail",
          );
          const inputJson = JSON.stringify(observation.input);
          expect(inputJson).toContain(REDACT_REQUEST_LABEL);
          expect(inputJson).not.toContain(REDACT_REQUEST_EMAIL);
          const outputJson = JSON.stringify(observation.output);
          expect(outputJson).toContain(REDACT_RESPONSE_LABEL);
          expect(outputJson).not.toContain(REDACT_RESPONSE_TOKEN);
          expect(observation.metadata).toMatchObject({
            [AI_GATEWAY_GUARDRAILS_OUTCOME_METADATA_KEY]: "redact",
            [`${AI_GATEWAY_GUARDRAIL_METADATA_PREFIX}${inputGuardrailId}`]:
              "redact",
            [`${AI_GATEWAY_GUARDRAIL_METADATA_PREFIX}${outputGuardrailId}`]:
              "redact",
          });
          expect(observation.totalCost).toBeGreaterThan(0);
        },
        90_000,
        POLL_INTERVAL_MS,
      );
    },
    {
      guardrails: [
        {
          action: "REDACT",
          scope: "LAST_TURN_AND_OUTPUT",
          presets: ["email"],
          redactionLabel: REDACT_REQUEST_LABEL,
        },
        {
          action: "REDACT",
          scope: "OUTPUT",
          containsWords: [REDACT_RESPONSE_TOKEN],
          redactionLabel: REDACT_RESPONSE_LABEL,
        },
      ],
    },
  );
}

/**
 * Runs one non-streaming request for input-only formats (`openai.decisions`,
 * `openai.embeddings`) with an internal regex REDACT guardrail and verifies the
 * ingested observation stores the redacted input and guardrail metadata.
 */
export async function expectRedactedRequestOnly(
  input: Omit<CompletionRequest, "secretKey">,
) {
  await withGatewayApiKey(
    input.apiFormat,
    async ({ secretKey, guardrailIds: [inputGuardrailId] }) => {
      const { traceId, observationId } = await completeAndExpectIngested({
        ...input,
        secretKey,
      });
      const observation = await getObservationByIdFromEventsTable({
        id: observationId,
        projectId: suite.projectId,
        traceId,
        fetchWithInputOutput: true,
      });
      expect(observation?.level).toBe("WARNING");
      const inputJson = JSON.stringify(observation?.input);
      expect(inputJson).toContain(REDACT_REQUEST_LABEL);
      expect(inputJson).not.toContain(REDACT_REQUEST_EMAIL);
      expect(observation?.metadata).toMatchObject({
        [AI_GATEWAY_GUARDRAILS_OUTCOME_METADATA_KEY]: "redact",
        [`${AI_GATEWAY_GUARDRAIL_METADATA_PREFIX}${inputGuardrailId}`]:
          "redact",
      });
    },
    {
      guardrails: [
        {
          action: "REDACT",
          scope: "LAST_TURN",
          presets: ["email"],
          redactionLabel: REDACT_REQUEST_LABEL,
        },
      ],
    },
  );
}

export async function gatewayControlPlaneRequest(input: {
  apiFormat: GatewayApiFormat;
  virtualSecretKey: string;
  model: string;
}): Promise<unknown> {
  const timestamp = Math.floor(Date.now() / 1000);
  const body = JSON.stringify({
    apiFormat: input.apiFormat,
    model: input.model,
    requestBytes: 0,
  });
  const canonicalMessage = [
    "gateway-web-v2",
    timestamp.toString(),
    "POST",
    RESOLVE_PATH,
    sha256Hex(input.virtualSecretKey),
    sha256Hex(body),
  ].join("\n");
  const gatewayAuthorization = `HMAC v=2,timestamp=${timestamp},signature=${signHmacSha256(
    canonicalMessage,
    env.LANGFUSE_AI_GATEWAY_SERVICE_KEY!,
  )}`;

  const response = await fetch(`${BASE_URL}${RESOLVE_PATH}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${input.virtualSecretKey}`,
      "Content-Type": "application/json",
      "Langfuse-Gateway-Authorization": gatewayAuthorization,
    },
    body,
  });
  return readJsonResponse(response, 200, RESOLVE_PATH);
}

export async function expectGatewayError(
  response: Response,
  expectedStatus: number,
  error: object,
) {
  const text = await response.text();
  expect(response.status, text).toBe(expectedStatus);
  expect(JSON.parse(text)).toMatchObject({
    ...error,
    request_id: expect.stringMatching(/\S/),
  });
}

export async function ingestTrace(
  ingestionToken: string,
  apiFormat: GatewayApiFormat,
) {
  const { provider } = suite.connection;
  const traceIdBytes = randomBytes(16);
  const observationIdBytes = randomBytes(8);
  const traceId = traceIdBytes.toString("hex");
  const observationId = observationIdBytes.toString("hex");
  const startTimeUnixNano = BigInt(Date.now()) * 1_000_000n;
  // The payload claims another project everywhere a span can; ingestion must still
  // write only into the project named by the gateway token.
  const spoofedProjectId = `spoofed-${randomBytes(8).toString("hex")}`;
  const gatewayKeyId = `gateway-key-${randomBytes(8).toString("hex")}`;
  const spoofedProject = {
    key: "langfuse.project.id",
    value: { stringValue: spoofedProjectId },
  };
  const ExportTraceServiceRequest =
    $root.opentelemetry.proto.collector.trace.v1.ExportTraceServiceRequest;
  const requestBody = ExportTraceServiceRequest.encode(
    ExportTraceServiceRequest.fromObject({
      resourceSpans: [
        {
          resource: { attributes: [spoofedProject] },
          scopeSpans: [
            {
              scope: { name: "langfuse-ai-gateway-e2e", version: "1.0.0" },
              spans: [
                {
                  traceId: traceIdBytes,
                  spanId: observationIdBytes,
                  name: `Gateway E2E ${provider} ${apiFormat}`,
                  kind: 1,
                  startTimeUnixNano: startTimeUnixNano.toString(),
                  endTimeUnixNano: (startTimeUnixNano + 1_000_000n).toString(),
                  attributes: [
                    {
                      key: "langfuse.observation.type",
                      value: { stringValue: "generation" },
                    },
                    {
                      key: "gen_ai.request.model",
                      value: { stringValue: "ai-gateway-e2e" },
                    },
                    spoofedProject,
                    {
                      key: "langfuse.observation.metadata",
                      value: {
                        stringValue: JSON.stringify({
                          "langfuse.gateway.project.id": spoofedProjectId,
                          "langfuse.gateway.api_key.id": gatewayKeyId,
                        }),
                      },
                    },
                  ],
                  status: { code: 1 },
                },
              ],
            },
          ],
        },
      ],
    }),
  ).finish();
  const response = await fetch(`${BASE_URL}/api/public/otel/v1/traces`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${ingestionToken}`,
      "Langfuse-Gateway-Authorization": gatewayIngestionAuthorization(
        ingestionToken,
        requestBody,
      ),
      "Content-Type": "application/x-protobuf",
      "x-langfuse-ingestion-version": "4",
      "x-langfuse-sdk-name": "ai-gateway-e2e",
      "x-langfuse-sdk-version": "1.0.0",
    },
    body: requestBody,
  });
  await expectResponseStatus(response, 200, "/api/public/otel/v1/traces");

  await waitForExpect(
    async () => {
      const [trace, observation] = await Promise.all([
        getTraceByIdFromEventsTable({
          traceId,
          projectId: suite.projectId,
        }),
        getObservationByIdFromEventsTable({
          id: observationId,
          projectId: suite.projectId,
        }),
      ]);
      expect(trace?.id).toBe(traceId);
      expect(observation?.id).toBe(observationId);
      await expectStoredInOneProject({ observationId, traceId });
      const attribution = await queryClickhouse<{
        ingestion_api_key: string;
        service_name: string;
      }>({
        query: `SELECT ingestion_api_key, service_name FROM events_core
          WHERE span_id = {observationId: String} AND trace_id = {traceId: String}`,
        params: { observationId, traceId },
      });
      expect(attribution).toEqual([
        {
          ingestion_api_key: gatewayKeyId,
          service_name: "langfuse-ai-gateway",
        },
      ]);
    },
    40_000,
    POLL_INTERVAL_MS,
  );

  return { traceId, observationId };
}

async function addProviderConnection({ models, ...spec }: ConnectionSpec) {
  const created = await suite.admin.caller.aiGateway.createConnection({
    ...spec,
    orgId: ORGANIZATION_ID,
    // Unique per run so a connection left by an aborted run cannot collide.
    name: `e2e-${spec.provider.toLowerCase().replaceAll("_", "-")}-${randomBytes(3).toString("hex")}`,
  });
  createdConnectionId = created.id;
  expect(created.status).toBe(GatewayConnectionStatus.ENABLED);

  // Azure validates the key on a route it may list, then discovers
  // deployments on one it may not, so check the catalog as well.
  const catalog = await retryTransient(
    () =>
      suite.admin.caller.aiGateway.getConnectionModels({
        orgId: ORGANIZATION_ID,
        id: created.id,
      }),
    (result) => !result.success && TRANSIENT_DISCOVERY_ERRORS.has(result.error),
  );
  expect(catalog.success, JSON.stringify(catalog)).toBe(true);
  let { updatedAt } = created;
  if (
    created.modelListingDenied ||
    (catalog.success && catalog.modelListingDenied)
  ) {
    for (const model of models) {
      ({ updatedAt } =
        await suite.admin.caller.aiGateway.addConnectionCustomModel({
          orgId: ORGANIZATION_ID,
          id: created.id,
          model,
          expectedUpdatedAt: updatedAt,
        }));
    }
  }
  await selectOnlyConnection(created.id);
  return { id: created.id, name: created.name, provider: spec.provider };
}

async function cleanUpTestArtifacts() {
  if (guardrailIds.size > 0) {
    await prisma.gatewayGuardrail.deleteMany({
      where: { id: { in: [...guardrailIds] } },
    });
  }
  if (apiKeyIds.size > 0) {
    await prisma.apiKey.deleteMany({
      where: { id: { in: [...apiKeyIds] } },
    });
  }
}

async function restoreProviderConnections() {
  if (createdConnectionId) {
    await prisma.gatewayAiConnection.deleteMany({
      where: { id: createdConnectionId },
    });
  }
  if (connectionSnapshots.length === 0) return;

  await prisma.$transaction(
    connectionSnapshots.map(({ id, status, updatedAt }) =>
      prisma.gatewayAiConnection.update({
        where: { id },
        data: { status, updatedAt },
      }),
    ),
  );
  await clearModelCaches([
    ...connectionSnapshots.map(({ id }) => id),
    ...(createdConnectionId ? [createdConnectionId] : []),
  ]);
}

async function restoreGatewayConfig() {
  if (!gatewayConfigPrepared) return;

  if (gatewayConfigSnapshot) {
    await prisma.gatewayConfig.update({
      where: { organizationId: ORGANIZATION_ID },
      data: gatewayConfigSnapshot,
    });
  } else {
    await prisma.gatewayConfig.deleteMany({
      where: { organizationId: ORGANIZATION_ID },
    });
  }
}

export async function createGatewayAdmin() {
  const membership = await prisma.organizationMembership.findFirst({
    where: { orgId: ORGANIZATION_ID, role: Role.OWNER },
    select: { userId: true },
  });
  if (!membership) {
    throw new Error(
      `Organization ${ORGANIZATION_ID} needs an owner before running this suite.`,
    );
  }
  const [organization, user] = await Promise.all([
    prisma.organization.findUniqueOrThrow({
      where: { id: ORGANIZATION_ID },
      select: { id: true, name: true },
    }),
    prisma.user.findUniqueOrThrow({
      where: { id: membership.userId },
      select: { id: true, name: true, email: true },
    }),
  ]);
  const session: Session = createSession({
    user: {
      id: user.id,
      name: user.name,
      featureFlags: testFeatureFlags({ templateFlag: false }),
    },
    organizations: [
      {
        id: organization.id,
        role: Role.OWNER,
        name: organization.name,
        plan: "oss",
        aiTelemetryEnabled: true,
      },
    ],
  });
  const context = createInnerTRPCContext({ session, headers: {} });
  return {
    caller: appRouter.createCaller({ ...context, prisma }),
    userId: user.id,
    userName: user.name,
    userEmail: user.email,
  };
}

async function selectOnlyConnection(targetConnectionId: string) {
  await prisma.$transaction([
    prisma.gatewayAiConnection.updateMany({
      where: {
        organizationId: ORGANIZATION_ID,
        id: { not: targetConnectionId },
      },
      data: { status: GatewayConnectionStatus.DISABLED },
    }),
    prisma.gatewayAiConnection.update({
      where: { id: targetConnectionId },
      data: { status: GatewayConnectionStatus.ENABLED },
    }),
  ]);
  await clearModelCaches([
    ...connectionSnapshots.map(({ id }) => id),
    targetConnectionId,
  ]);
}

async function clearModelCaches(connectionIds: string[]) {
  const catalogService = new GatewayModelCatalogService(prisma, redis);
  await Promise.all(
    connectionIds.map((connectionId) =>
      catalogService.clearModelCache(ORGANIZATION_ID, connectionId),
    ),
  );
}

async function expectStoredInOneProject(input: {
  observationId: string;
  traceId: string;
}) {
  const projects = await queryClickhouse<{ project_id: string }>({
    query: `SELECT DISTINCT project_id FROM events_core
      WHERE span_id = {observationId: String} AND trace_id = {traceId: String}`,
    params: input,
  });
  expect(projects.map(({ project_id }) => project_id)).toEqual([
    suite.projectId,
  ]);
}

function gatewayIngestionAuthorization(token: string, body: Uint8Array) {
  const timestamp = Math.floor(Date.now() / 1000);
  const canonicalMessage = [
    "gateway-web-v2",
    timestamp.toString(),
    "POST",
    "/api/public/otel/v1/traces",
    sha256Hex(token),
    sha256Hex(body),
  ].join("\n");
  return `HMAC v=2,timestamp=${timestamp},signature=${signHmacSha256(
    canonicalMessage,
    env.LANGFUSE_AI_GATEWAY_SERVICE_KEY!,
  )}`;
}

/** Repeats `attempt` while `isTransient` holds, then returns the last result for the caller to assert on. */
async function retryTransient<T>(
  attempt: () => Promise<T>,
  isTransient: (result: T) => boolean | Promise<boolean>,
) {
  for (const delayMs of TRANSIENT_RETRY_DELAYS_MS) {
    const result = await attempt();
    if (!(await isTransient(result))) return result;
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  return attempt();
}

async function isGatewayUnavailable(response: Response) {
  if (response.status !== 503) return false;
  const body: unknown = await response
    .clone()
    .json()
    .catch(() => null);
  return gatewayUnavailableSchema.safeParse(body).success;
}

async function readJsonResponse<T = unknown>(
  response: Response,
  expectedStatus: number,
  label: string,
): Promise<T> {
  const text = await response.text();
  if (response.status !== expectedStatus) {
    throw new Error(
      `${label} returned ${response.status}; expected ${expectedStatus}. Response: ${text}`,
    );
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`${label} returned invalid JSON`);
  }
}

async function expectResponseStatus(
  response: Response,
  expectedStatus: number,
  label: string,
) {
  if (response.status === expectedStatus) return;
  throw new Error(
    `${label} returned ${response.status}; expected ${expectedStatus}. Response: ${await response.text()}`,
  );
}

function sha256Hex(value: string | Uint8Array) {
  return typeof value === "string"
    ? createHash("sha256").update(value, "utf8").digest("hex")
    : createHash("sha256").update(value).digest("hex");
}

function expectRequestedProviderModel(actual: unknown, requested: string) {
  const value = typeof actual === "string" ? actual : "";
  const matches =
    value === requested ||
    value.startsWith(`${requested}-`) ||
    value.startsWith(`${requested}.`);
  expect(
    matches,
    `expected ${JSON.stringify(actual)} to equal ${requested} or a dated snapshot of it`,
  ).toBe(true);
}

function expectedProvidedUsage(
  apiFormat: GatewayApiFormat,
  usage: unknown,
): Record<string, number> {
  const projected = projectGatewayUsage(apiFormat, usage);
  const parsed = projected ? UsageDetails.safeParse(projected) : null;
  if (!parsed?.success || !parsed.data) {
    throw new Error(
      `Provider usage for ${apiFormat} did not convert: ${JSON.stringify(usage)}`,
    );
  }
  if (!Object.values(parsed.data).some((value) => value > 0)) {
    throw new Error(
      `Provider usage for ${apiFormat} has no positive counters: ${JSON.stringify(usage)}`,
    );
  }
  return parsed.data;
}

function projectGatewayUsage(apiFormat: GatewayApiFormat, usage: unknown) {
  if (!usage || typeof usage !== "object" || Array.isArray(usage)) return null;
  const record = usage as Record<string, unknown>;
  if (apiFormat === "anthropic.messages") return record;
  if (apiFormat === "openai.embeddings") {
    return isCountedToken(record.prompt_tokens)
      ? { input: record.prompt_tokens }
      : null;
  }
  if (apiFormat === "openai.responses" || apiFormat === "openai.decisions") {
    return projectOpenAiUsage(
      record,
      ["input_tokens", "output_tokens", "total_tokens"],
      ["input_tokens_details", "output_tokens_details"],
    );
  }
  return projectOpenAiUsage(
    record,
    ["prompt_tokens", "completion_tokens", "total_tokens"],
    ["prompt_tokens_details", "completion_tokens_details"],
  );
}

function projectOpenAiUsage(
  usage: Record<string, unknown>,
  counters: readonly [string, string, string],
  details: readonly [string, string],
) {
  const projected: Record<string, unknown> = {};
  for (const key of counters) {
    const value = usage[key];
    if (!isCountedToken(value)) return null;
    projected[key] = value;
  }
  for (const [index, key] of details.entries()) {
    const value = usage[key];
    if (value === null) {
      projected[key] = null;
      continue;
    }
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    projected[key] = filterOpenAiDetailObject(value, index === 0);
  }
  return projected;
}

function filterOpenAiDetailObject(
  details: object,
  allowCacheWriteDetails: boolean,
): Record<string, number | null | Record<string, number | null>> {
  const kept: Record<string, number | null | Record<string, number | null>> =
    {};
  for (const [detailKey, detailValue] of Object.entries(details)) {
    if (detailValue === null || isCountedToken(detailValue)) {
      kept[detailKey] = detailValue;
    } else if (
      allowCacheWriteDetails &&
      detailKey === "cache_write_tokens_details" &&
      typeof detailValue === "object" &&
      !Array.isArray(detailValue)
    ) {
      const nested: Record<string, number | null> = {};
      for (const [nestedKey, nestedValue] of Object.entries(detailValue)) {
        if (nestedValue === null || isCountedToken(nestedValue)) {
          nested[nestedKey] = nestedValue;
        }
      }
      if (Object.keys(nested).length > 0) {
        kept[detailKey] = nested;
      }
    }
  }
  return kept;
}

function isCountedToken(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function resolveGatewayBinary() {
  const override = process.env.LANGFUSE_AI_GATEWAY_BIN;
  if (override) {
    if (!existsSync(override)) {
      throw new Error(`LANGFUSE_AI_GATEWAY_BIN does not exist: ${override}`);
    }
    return override;
  }
  const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../../../..",
  );
  const binaryName =
    process.platform === "win32" ? "ai-gateway.exe" : "ai-gateway";
  for (const profile of ["release", "debug"]) {
    const candidate = path.join(
      root,
      "ai-gateway",
      "target",
      profile,
      binaryName,
    );
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(
    "Build the AI gateway before this suite (`pnpm --filter ai-gateway build`) or set LANGFUSE_AI_GATEWAY_BIN.",
  );
}

/** The gateway keeps spend counters in the stack's Redis unless told otherwise. */
function gatewayRedisUrl() {
  const configured =
    process.env.LANGFUSE_AI_GATEWAY_REDIS_URL ??
    process.env.REDIS_CONNECTION_STRING;
  if (configured) return configured;
  const auth = process.env.REDIS_AUTH
    ? `:${encodeURIComponent(process.env.REDIS_AUTH)}@`
    : "";
  return `redis://${auth}${process.env.REDIS_HOST ?? "127.0.0.1"}:${process.env.REDIS_PORT ?? "6379"}`;
}

function reserveLoopbackPort() {
  return new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("Could not reserve a gateway port"));
        return;
      }
      const { port } = address;
      server.close((error) => {
        if (error) reject(error);
        else resolve(port);
      });
    });
  });
}

export async function startGatewayProcess(extraEnv?: Record<string, string>) {
  if (!env.LANGFUSE_AI_GATEWAY_SERVICE_KEY) {
    throw new Error(
      "Set LANGFUSE_AI_GATEWAY_SERVICE_KEY before starting the gateway process.",
    );
  }
  const binary = resolveGatewayBinary();
  const port = await reserveLoopbackPort();
  const logs: string[] = [];
  const appendLog = (chunk: string) => {
    logs.push(chunk);
    const joined = logs.join("");
    if (joined.length > 16_000) {
      logs.splice(0, logs.length, joined.slice(-12_000));
    }
  };
  const child = spawn(binary, [], {
    env: {
      ...process.env,
      ...extraEnv,
      LANGFUSE_AI_GATEWAY_WEB_URL: BASE_URL,
      LANGFUSE_AI_GATEWAY_SERVICE_KEY: env.LANGFUSE_AI_GATEWAY_SERVICE_KEY,
      LANGFUSE_AI_GATEWAY_LISTEN_ADDRESS: `127.0.0.1:${port}`,
      LANGFUSE_AI_GATEWAY_AUTO_INCREMENT_LISTEN_PORT: "false",
      LANGFUSE_AI_GATEWAY_CONNECTION_DRAIN_TIMEOUT_SECONDS: "5",
      LANGFUSE_AI_GATEWAY_TELEMETRY_BATCH_LINGER_MS: "10",
      LANGFUSE_AI_GATEWAY_REDIS_URL: gatewayRedisUrl(),
      LANGFUSE_LOG_FORMAT: "json",
      LANGFUSE_LOG_LEVEL: "info",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout?.setEncoding("utf8");
  child.stderr?.setEncoding("utf8");
  child.stdout?.on("data", appendLog);
  child.stderr?.on("data", appendLog);
  const url = `http://127.0.0.1:${port}`;
  let startupError: Error | undefined;
  child.once("error", (error) => {
    startupError = error;
  });
  try {
    await waitForGatewayReady(child, url, logs, () => startupError);
  } catch (error) {
    await stopGatewayProcess(child);
    throw error;
  }
  return {
    url,
    stop: () => stopGatewayProcess(child),
  };
}

async function waitForGatewayReady(
  child: ChildProcess,
  url: string,
  logs: string[],
  startupError: () => Error | undefined,
) {
  const deadline = Date.now() + 20_000;
  let lastError = "gateway did not become ready";
  while (Date.now() < deadline) {
    const error = startupError();
    if (error) {
      throw new Error(
        `AI gateway failed to start: ${error.message}\n${logs.join("")}`,
      );
    }
    if (child.exitCode != null || child.signalCode != null) {
      throw new Error(
        `AI gateway exited ${child.exitCode ?? child.signalCode} before ready.\n${logs.join("")}`,
      );
    }
    try {
      const response = await fetch(`${url}/ready`, {
        signal: AbortSignal.timeout(500),
      });
      if (response.ok) return;
      lastError = `ready returned ${response.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : "connection failed";
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`${lastError}\n${logs.join("")}`);
}

function stopGatewayProcess(child: ChildProcess) {
  if (child.pid == null || child.exitCode != null || child.signalCode != null) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
    }, 15_000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    child.kill("SIGTERM");
  });
}

export function assertLocalTestTarget() {
  const allowedHosts = new Set([
    "localhost",
    "127.0.0.1",
    "::1",
    "postgres",
    "host.docker.internal",
  ]);
  const apiHost = new URL(BASE_URL).hostname;
  const databaseHost = new URL(env.DATABASE_URL).hostname;
  if (!allowedHosts.has(apiHost) || !allowedHosts.has(databaseHost)) {
    throw new Error(
      "Gateway E2E changes provider connection state and may only run against a local API and database.",
    );
  }
}

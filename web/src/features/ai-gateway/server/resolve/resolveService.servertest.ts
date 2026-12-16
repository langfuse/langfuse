import type { PrismaClient } from "@langfuse/shared/src/db";
import type * as Encryption from "@langfuse/shared/encryption";
import type * as SharedServer from "@langfuse/shared/src/server";
import type * as BedrockRoleCredentials from "@langfuse/shared/src/server/ee/bedrockRoleAuth/bedrockRoleCredentials";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GatewayApiKeyAuthenticator } from "@/src/features/ai-gateway/server/auth/gatewayApiKeyAuthenticator";
import {
  type GatewayApiFormat,
  GatewayResolveResponseSchema,
} from "@/src/features/ai-gateway/server/provider/registry";
import { GatewayResolveService } from "./resolveService";

const mockEnv = vi.hoisted(() => ({
  LANGFUSE_AI_GATEWAY_DEPLOYED: "true",
  LANGFUSE_AI_GATEWAY_ENABLED: "false",
  LANGFUSE_AI_GATEWAY_ORGANIZATION_ID_ALLOWLIST: ["org-1"],
  // Caching is covered against real Redis in the control-plane servertest;
  // these cases are about what the service does with a database row.
  LANGFUSE_AI_GATEWAY_CACHE_RESOLVE_ENABLED: "false",
  LANGFUSE_AI_GATEWAY_JWT_PRIVATE_KEY: "private-key" as string | undefined,
  LANGFUSE_AI_GATEWAY_JWT_PUBLIC_KEY: "public-key" as string | undefined,
  LANGFUSE_AI_GATEWAY_JWT_KEY_ID: "key-id" as string | undefined,
  LANGFUSE_AI_GATEWAY_JWT_ISSUER: "test-issuer",
  LANGFUSE_AI_GATEWAY_JWT_AUDIENCE: "test-audience",
  LANGFUSE_AI_GATEWAY_AZURE_MANAGED_IDENTITY_ENABLED: "false" as
    | "true"
    | "false",
  NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: undefined as string | undefined,
}));

vi.mock("@/src/env.mjs", () => ({ env: mockEnv }));

vi.mock("@/src/server/utils/jwt", () => ({
  createEs256JwtSigner: vi.fn(() => ({
    sign: vi.fn(() => "ingestion-token"),
  })),
  createEs256JwtVerifier: vi.fn(() => ({ verify: vi.fn() })),
}));

const assumeGatewayBedrockRole = vi.hoisted(() =>
  vi.fn(async () => ({
    accessKeyId: "ASIA-BEDROCK-ROLE",
    secretAccessKey: "bedrock-role-secret",
    sessionToken: "bedrock-role-session",
  })),
);

const getAzureEntraAccessToken = vi.hoisted(() =>
  vi.fn(async () => "entra-access-token"),
);

vi.mock("@langfuse/shared/src/server", async (importOriginal) => {
  const actual = await importOriginal<typeof SharedServer>();
  return {
    ...actual,
    getAzureEntraAccessToken,
  };
});

vi.mock(
  "@langfuse/shared/src/server/ee/bedrockRoleAuth/bedrockRoleCredentials",
  async (importOriginal) => ({
    ...(await importOriginal<typeof BedrockRoleCredentials>()),
    createGatewayBedrockRoleCredentialProvider: vi.fn(
      () => assumeGatewayBedrockRole,
    ),
  }),
);

const { encrypt: realEncrypt } = await vi.importActual<typeof Encryption>(
  "@langfuse/shared/encryption",
);

vi.mock("@langfuse/shared/encryption", () => ({
  decrypt: vi.fn((value: string) => {
    if (value === "corrupt-bedrock-guardrail") {
      throw new Error("Unsupported state or unable to authenticate data");
    }
    if (value === "encrypted-bedrock-guardrail") {
      return JSON.stringify({ apiKey: "bedrock-guardrail-key" });
    }
    if (value === "encrypted-bedrock-role") {
      return JSON.stringify({
        roleArn: "arn:aws:iam::123456789012:role/langfuse-bedrock",
      });
    }
    if (value === "encrypted-azure-sp") {
      return JSON.stringify({
        tenantId: "00000000-0000-0000-0000-000000000001",
        clientId: "11111111-1111-1111-1111-111111111111",
        clientSecret: "sp-secret",
      });
    }
    if (value === "encrypted-azure-mi") {
      return "__AZURE_DEFAULT_CREDENTIALS__";
    }
    return "sk-test";
  }),
}));

const serviceWith = (
  findFirst: () => Promise<unknown>,
  keyOrgId = "org-1",
  guardrails: unknown[] = [],
  guardrailConnections: unknown[] = [],
  groupMemberships: unknown[] = [],
  rateLimitPolicies: unknown[] = [],
) => {
  const prisma = {
    apiKey: { findFirst },
    gatewayGuardrail: { findMany: () => Promise.resolve(guardrails) },
    gatewayPolicy: {
      findMany: () => Promise.resolve(rateLimitPolicies),
    },
    gatewayModelAccessPolicy: {
      findMany: () =>
        Promise.resolve([
          {
            id: "default",
            allowedModels: ["*"],
            onlyPricedModels: false,
            allowFastMode: true,
            maxReasoningLevel: null,
            assignments: [{ scope: "ORGANIZATION" }],
          },
        ]),
    },
    gatewayAiConnection: {
      findMany: () => Promise.resolve(guardrailConnections),
    },
    groupMembership: { findMany: () => Promise.resolve(groupMemberships) },
    roleAssignment: {
      findMany: () =>
        Promise.resolve([
          {
            systemRole: "AI_GATEWAY_INFERENCE",
            orgId: keyOrgId,
            projectId: null,
          },
        ]),
    },
  } as unknown as PrismaClient;
  const contextResolver = new GatewayApiKeyAuthenticator(prisma);
  const service = new GatewayResolveService();

  return {
    resolve: async (params: {
      fastHashedSecretKey: string;
      apiFormat: GatewayApiFormat;
    }) => {
      const context = await contextResolver.authenticateRequest({
        ...params,
        model: "Production OpenAI:gpt-4o",
      });
      return service.resolve({
        context,
        apiFormat: params.apiFormat,
        pricing: service.findPricing(context),
      });
    },
  };
};

const row = (overrides: {
  ingestionMode?: string;
  projectOrgId?: string;
  withoutProject?: boolean;
  metadata?: unknown;
  userId?: string | null;
  note?: string | null;
  user?: { name: string | null; email: string | null } | null;
  cloudConfig?: unknown;
}) => ({
  id: "key-1",
  orgId: "org-1",
  userId: overrides.userId === undefined ? "user-1" : overrides.userId,
  expiresAt: null,
  note: overrides.note === undefined ? "CI key" : overrides.note,
  user:
    overrides.user === null
      ? null
      : {
          ...(overrides.user ?? { name: "Alice", email: "alice@example.com" }),
          organizationMemberships: [{ orgId: "org-1", role: "MEMBER" }],
        },
  gatewayAssociation:
    overrides.metadata === undefined ? null : { metadata: overrides.metadata },
  gatewaySpendLimits: [],
  organization: {
    cloudConfig: overrides.cloudConfig ?? null,
    gatewaySpendLimits: [],
    gatewayConfig: {
      defaultIngestionProjectId: overrides.withoutProject ? null : "project-1",
      ingestionMode: overrides.ingestionMode ?? "USAGE",
      defaultIngestionProject: overrides.withoutProject
        ? null
        : {
            id: "project-1",
            orgId: overrides.projectOrgId ?? "org-1",
            deletedAt: null,
          },
    },
    gatewayAiConnections: [
      {
        id: "connection-1",
        name: "Production OpenAI",
        provider: "OPENAI",
        encryptedCredential: "encrypted-credential",
        allowedModels: null,
      },
    ],
  },
});

describe("GatewayResolveService", () => {
  it("hands over the provider credential and cannot be told to attribute elsewhere", async () => {
    const service = serviceWith(() =>
      Promise.resolve(
        row({ metadata: { team: "platform", project_id: "spoofed-project" } }),
      ),
    );

    await expect(
      service.resolve({
        fastHashedSecretKey: "hashed-secret-key",
        apiFormat: "openai.responses",
      }),
    ).resolves.toEqual({
      version: 1,
      connection: {
        id: "connection-1",
        name: "Production OpenAI",
        provider: "openai",
        provider_model: "gpt-4o",
        api_format: "openai.responses",
        base_url: "https://api.openai.com/v1",
        auth: { type: "Bearer", token: "sk-test" },
        extra_headers: {},
      },
      // Metadata stays in its own object, so a metadata key called project_id
      // cannot redirect attribution.
      attribution: {
        organization_id: "org-1",
        project_id: "project-1",
        key_id: "key-1",
        user_id: "user-1",
        key_name: "CI key",
        user_name: "Alice",
        user_email: "alice@example.com",
        user_groups: [],
        key_metadata: { team: "platform", project_id: "spoofed-project" },
        provider_connection_id: "connection-1",
      },
      ingestion_mode: "usage",
      ingestion: {
        access_token: "ingestion-token",
        token_type: "Bearer",
        expires_at: expect.any(Number),
      },
      spend_limits: [],
      rate_limits: [],
      guardrails: [],
      response_guardrails: [],
      request_limits: {
        allow_fast_mode: true,
        max_reasoning_level: null,
      },
      pricing: null,
    });
  });

  it.each([
    { note: "", userId: null, user: null },
    { note: null, userId: "user-1", user: { name: null, email: null } },
    { note: null, userId: "user-1", user: { name: "", email: "" } },
  ])(
    "sends absent key snapshots as null (%o)",
    async ({ note, userId, user }) => {
      const service = serviceWith(() =>
        Promise.resolve(row({ note, userId, user })),
      );

      await expect(
        service.resolve({
          fastHashedSecretKey: "hashed-secret-key",
          apiFormat: "openai.responses",
        }),
      ).resolves.toMatchObject({
        attribution: {
          key_name: null,
          user_id: userId,
          user_name: null,
          user_email: null,
          user_groups: [],
        },
      });
    },
  );

  it("includes the key owner's organization groups on attribution only when entitled", async () => {
    const memberships = [
      {
        organizationMembership: { userId: "user-1" },
        group: {
          id: "grp-eng",
          displayName: "Engineering",
          gatewaySpendLimits: [],
        },
      },
      {
        organizationMembership: { userId: "user-1" },
        group: {
          id: "grp-ml",
          displayName: "ML Platform",
          gatewaySpendLimits: [],
        },
      },
    ];

    const entitledService = serviceWith(
      () => Promise.resolve(row({ cloudConfig: { plan: "Enterprise" } })),
      "org-1",
      [],
      [],
      memberships,
    );
    const entitled = await entitledService.resolve({
      fastHashedSecretKey: "hashed-secret-key",
      apiFormat: "openai.responses",
    });
    expect(
      GatewayResolveResponseSchema.parse(entitled).attribution.user_groups,
    ).toEqual([
      { id: "grp-eng", name: "Engineering" },
      { id: "grp-ml", name: "ML Platform" },
    ]);

    const unentitledService = serviceWith(
      () => Promise.resolve(row({ cloudConfig: { plan: "Hobby" } })),
      "org-1",
      [],
      [],
      memberships,
    );
    const unentitled = await unentitledService.resolve({
      fastHashedSecretKey: "hashed-secret-key",
      apiFormat: "openai.responses",
    });
    expect(
      GatewayResolveResponseSchema.parse(unentitled).attribution.user_groups,
    ).toEqual([]);
  });

  it("drops key metadata that is not a flat object of scalars", async () => {
    const service = serviceWith(() =>
      Promise.resolve(row({ metadata: [{ team: "platform" }] })),
    );

    await expect(
      service.resolve({
        fastHashedSecretKey: "hashed-secret-key",
        apiFormat: "openai.responses",
      }),
    ).resolves.toMatchObject({
      attribution: {
        organization_id: "org-1",
        project_id: "project-1",
        key_id: "key-1",
        key_metadata: {},
        provider_connection_id: "connection-1",
      },
    });
  });

  it("resolves a key without a gateway association with empty metadata", async () => {
    const service = serviceWith(() => Promise.resolve(row({})));

    await expect(
      service.resolve({
        fastHashedSecretKey: "hashed-secret-key",
        apiFormat: "openai.responses",
      }),
    ).resolves.toMatchObject({
      attribution: { key_id: "key-1", key_metadata: {} },
    });
  });

  it("attributes a key that is not bound to a user to no user", async () => {
    const service = serviceWith(() => Promise.resolve(row({ userId: null })));

    await expect(
      service.resolve({
        fastHashedSecretKey: "hashed-secret-key",
        apiFormat: "openai.responses",
      }),
    ).resolves.toMatchObject({
      attribution: { key_id: "key-1", user_id: null },
    });
  });

  it("refuses to resolve when the ingestion project belongs to another organization", async () => {
    const service = serviceWith(() =>
      Promise.resolve(row({ projectOrgId: "org-other" })),
    );

    await expect(
      service.resolve({
        fastHashedSecretKey: "hashed-secret-key",
        apiFormat: "openai.responses",
      }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("refuses to resolve USAGE mode without an ingestion project", async () => {
    const service = serviceWith(() =>
      Promise.resolve(row({ withoutProject: true })),
    );

    await expect(
      service.resolve({
        fastHashedSecretKey: "hashed-secret-key",
        apiFormat: "openai.responses",
      }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it.each([
    { withoutProject: true, projectId: null },
    { withoutProject: false, projectId: "project-1" },
  ])(
    "resolves NONE mode without signing keys (project: $projectId)",
    async ({ withoutProject, projectId }) => {
      const signingKeys = {
        LANGFUSE_AI_GATEWAY_JWT_PRIVATE_KEY:
          mockEnv.LANGFUSE_AI_GATEWAY_JWT_PRIVATE_KEY,
        LANGFUSE_AI_GATEWAY_JWT_PUBLIC_KEY:
          mockEnv.LANGFUSE_AI_GATEWAY_JWT_PUBLIC_KEY,
        LANGFUSE_AI_GATEWAY_JWT_KEY_ID: mockEnv.LANGFUSE_AI_GATEWAY_JWT_KEY_ID,
      };
      Object.assign(mockEnv, {
        LANGFUSE_AI_GATEWAY_JWT_PRIVATE_KEY: undefined,
        LANGFUSE_AI_GATEWAY_JWT_PUBLIC_KEY: undefined,
        LANGFUSE_AI_GATEWAY_JWT_KEY_ID: undefined,
      });
      try {
        const service = serviceWith(() =>
          Promise.resolve(row({ ingestionMode: "NONE", withoutProject })),
        );

        await expect(
          service.resolve({
            fastHashedSecretKey: "hashed-secret-key",
            apiFormat: "openai.responses",
          }),
        ).resolves.toMatchObject({
          connection: { id: "connection-1", provider_model: "gpt-4o" },
          attribution: { organization_id: "org-1", project_id: projectId },
          ingestion_mode: "none",
          ingestion: null,
        });
      } finally {
        Object.assign(mockEnv, signingKeys);
      }
    },
  );

  describe("on Langfuse Cloud", () => {
    beforeEach(() => {
      mockEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = "EU";
    });
    afterEach(() => {
      mockEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = undefined;
    });

    it("resolves a stored NONE mode as USAGE with an ingestion grant", async () => {
      const service = serviceWith(() =>
        Promise.resolve(row({ ingestionMode: "NONE" })),
      );

      await expect(
        service.resolve({
          fastHashedSecretKey: "hashed-secret-key",
          apiFormat: "openai.responses",
        }),
      ).resolves.toMatchObject({
        attribution: { project_id: "project-1" },
        ingestion_mode: "usage",
        ingestion: { access_token: "ingestion-token", token_type: "Bearer" },
      });
    });

    it("refuses to resolve a stored NONE mode without an ingestion project", async () => {
      const service = serviceWith(() =>
        Promise.resolve(row({ ingestionMode: "NONE", withoutProject: true })),
      );

      await expect(
        service.resolve({
          fastHashedSecretKey: "hashed-secret-key",
          apiFormat: "openai.responses",
        }),
      ).rejects.toMatchObject({ status: 403 });
    });
  });

  it("rejects an unknown or expired gateway key", async () => {
    const service = serviceWith(() => Promise.resolve(null));

    await expect(
      service.resolve({
        fastHashedSecretKey: "invalid-hashed-secret-key",
        apiFormat: "openai.responses",
      }),
    ).rejects.toMatchObject({ status: 401 });
  });

  it("rejects gateway keys from organizations outside the allowlist", async () => {
    const service = serviceWith(
      () =>
        Promise.resolve({
          id: "key-1",
          orgId: "org-not-allowed",
          expiresAt: null,
          gatewayAssociation: null,
          gatewaySpendLimits: [],
          organization: {
            gatewaySpendLimits: [],
            gatewayConfig: null,
            gatewayAiConnections: [],
          },
        }),
      "org-not-allowed",
    );

    await expect(
      service.resolve({
        fastHashedSecretKey: "hashed-secret-key",
        apiFormat: "openai.responses",
      }),
    ).rejects.toMatchObject({
      status: 403,
      message: "Gateway is not enabled for this organization",
    });
  });

  it("decrypts Bedrock guardrail API keys in the resolve response", async () => {
    const service = serviceWith(() => Promise.resolve(row({})), "org-1", [
      {
        id: "gr-bedrock",
        name: "Bedrock filter",
        type: "BEDROCK",
        action: "BLOCK",
        redactionLabel: null,
        config: {
          guardrailId: "abc123def",
          guardrailVersion: "1",
          region: "us-east-1",
        },
        encryptedCredential: "encrypted-bedrock-guardrail",
      },
      {
        id: "gr-bedrock-enforce",
        name: "Bedrock enforce",
        type: "BEDROCK",
        action: "ENFORCE",
        redactionLabel: null,
        config: {
          guardrailId: "abc123def",
          guardrailVersion: "2",
          region: "us-east-1",
        },
        encryptedCredential: "encrypted-bedrock-guardrail",
      },
    ]);

    await expect(
      service.resolve({
        fastHashedSecretKey: "hashed-secret-key",
        apiFormat: "openai.responses",
      }),
    ).resolves.toMatchObject({
      guardrails: [
        {
          id: "gr-bedrock",
          name: "Bedrock filter",
          type: "bedrock",
          action: "enforce",
          patterns: [],
          guardrail_id: "abc123def",
          guardrail_version: "1",
          region: "us-east-1",
          api_key: "bedrock-guardrail-key",
        },
        {
          id: "gr-bedrock-enforce",
          name: "Bedrock enforce",
          type: "bedrock",
          action: "enforce",
          patterns: [],
          guardrail_id: "abc123def",
          guardrail_version: "2",
          region: "us-east-1",
          api_key: "bedrock-guardrail-key",
        },
      ],
    });
  });

  it("decrypts Lakera guardrail API keys and forwards the project in the resolve response", async () => {
    const service = serviceWith(() => Promise.resolve(row({})), "org-1", [
      {
        id: "gr-lakera",
        name: "Lakera project",
        type: "LAKERA",
        action: "BLOCK",
        scope: "LAST_TURN",
        redactionLabel: null,
        config: { region: "eu", projectId: "project-123" },
        encryptedCredential: "encrypted-lakera-guardrail",
      },
      {
        id: "gr-lakera-default",
        name: "Lakera default policy",
        type: "LAKERA",
        action: "LOG",
        scope: "LAST_TURN",
        redactionLabel: null,
        config: { region: "ap-southeast-1" },
        encryptedCredential: "encrypted-lakera-guardrail",
      },
    ]);

    const response = await service.resolve({
      fastHashedSecretKey: "hashed-secret-key",
      apiFormat: "openai.responses",
    });
    expect(response.guardrails).toEqual([
      {
        id: "gr-lakera",
        name: "Lakera project",
        type: "lakera",
        action: "block",
        scope: "last_turn",
        patterns: [],
        region: "eu",
        project_id: "project-123",
        api_key: "sk-test",
      },
      {
        id: "gr-lakera-default",
        name: "Lakera default policy",
        type: "lakera",
        action: "log",
        scope: "last_turn",
        patterns: [],
        region: "ap-southeast-1",
        api_key: "sk-test",
      },
    ]);
  });

  it("resolves OpenAI moderation guardrails with a decrypted key and fails closed on invalid config", async () => {
    const service = serviceWith(() => Promise.resolve(row({})), "org-1", [
      {
        id: "gr-moderation",
        name: "Moderation",
        type: "OPENAI_MODERATION",
        action: "ENFORCE",
        redactionLabel: null,
        config: { region: "eu" },
        encryptedCredential: "encrypted-openai-key",
      },
      {
        id: "gr-moderation-invalid",
        name: "Moderation invalid",
        type: "OPENAI_MODERATION",
        action: "LOG",
        redactionLabel: null,
        config: { region: "eu.evil.example" },
        encryptedCredential: "encrypted-openai-key",
      },
    ]);

    const response = await service.resolve({
      fastHashedSecretKey: "hashed-secret-key",
      apiFormat: "openai.responses",
    });
    expect(response.guardrails).toEqual([
      {
        id: "gr-moderation",
        name: "Moderation",
        type: "openai_moderation",
        action: "block",
        scope: "last_turn",
        patterns: [],
        region: "eu",
        api_key: "sk-test",
      },
      {
        id: "gr-moderation-invalid",
        name: "Moderation invalid",
        type: "fail_closed",
        action: "log",
        scope: "last_turn",
        patterns: [],
      },
    ]);
  });

  it("emits fail_closed when a Bedrock guardrail credential cannot be decrypted or config is invalid", async () => {
    const service = serviceWith(() => Promise.resolve(row({})), "org-1", [
      {
        id: "gr-corrupt-secret",
        name: "Corrupt secret",
        type: "BEDROCK",
        action: "ENFORCE",
        config: {
          guardrailId: "abc123def",
          guardrailVersion: "1",
          region: "us-east-1",
        },
        encryptedCredential: "corrupt-bedrock-guardrail",
      },
      {
        id: "gr-missing-secret",
        name: "Missing secret",
        type: "BEDROCK",
        action: "BLOCK",
        config: {
          guardrailId: "abc123def",
          guardrailVersion: "1",
          region: "us-east-1",
        },
        encryptedCredential: null,
      },
      {
        id: "gr-corrupt-enforce",
        name: "Corrupt enforce",
        type: "BEDROCK",
        action: "ENFORCE",
        redactionLabel: null,
        config: {
          guardrailId: "abc123def",
          guardrailVersion: "1",
          region: "us-east-1",
        },
        encryptedCredential: "corrupt-bedrock-guardrail",
      },
      {
        id: "gr-invalid-config",
        name: "Invalid config",
        type: "BEDROCK",
        action: "LOG",
        config: { region: "not-a-region" },
        encryptedCredential: "encrypted-bedrock-guardrail",
      },
    ]);

    const resolved = await service.resolve({
      fastHashedSecretKey: "hashed-secret-key",
      apiFormat: "openai.responses",
    });
    expect(GatewayResolveResponseSchema.parse(resolved)).toMatchObject({
      guardrails: [
        {
          id: "gr-corrupt-secret",
          name: "Corrupt secret",
          type: "fail_closed",
          action: "enforce",
          patterns: [],
        },
        {
          id: "gr-missing-secret",
          name: "Missing secret",
          type: "fail_closed",
          action: "enforce",
          patterns: [],
        },
        {
          id: "gr-corrupt-enforce",
          name: "Corrupt enforce",
          type: "fail_closed",
          action: "enforce",
          patterns: [],
        },
        {
          id: "gr-invalid-config",
          name: "Invalid config",
          type: "fail_closed",
          action: "log",
          patterns: [],
        },
      ],
      response_guardrails: [],
    });
  });

  it("partitions input, output, and combined scopes into guardrails and response_guardrails", async () => {
    const service = serviceWith(() => Promise.resolve(row({})), "org-1", [
      {
        id: "gr-regex-in",
        name: "Block input SSN",
        type: "REGEX",
        action: "BLOCK",
        scope: "LAST_TURN",
        redactionLabel: null,
        config: { presets: ["us_ssn"] },
        encryptedCredential: null,
      },
      {
        id: "gr-regex-out",
        name: "Redact output email",
        type: "REGEX",
        action: "REDACT",
        scope: "OUTPUT",
        redactionLabel: "[EMAIL]",
        config: { presets: ["email"] },
        encryptedCredential: null,
      },
      {
        id: "gr-bedrock-both",
        name: "Bedrock both",
        type: "BEDROCK",
        action: "ENFORCE",
        scope: "ENTIRE_INPUT_AND_OUTPUT",
        redactionLabel: null,
        config: {
          guardrailId: "abc123def",
          guardrailVersion: "1",
          region: "us-east-1",
        },
        encryptedCredential: "encrypted-bedrock-guardrail",
      },
    ]);

    const resolved = await service.resolve({
      fastHashedSecretKey: "hashed-secret-key",
      apiFormat: "openai.responses",
    });
    expect(GatewayResolveResponseSchema.parse(resolved)).toMatchObject({
      guardrails: [
        {
          id: "gr-regex-in",
          type: "regex",
          action: "block",
          scope: "last_turn",
        },
        {
          id: "gr-bedrock-both",
          type: "bedrock",
          action: "enforce",
          scope: "entire_input",
          guardrail_id: "abc123def",
        },
      ],
      response_guardrails: [
        {
          id: "gr-regex-out",
          type: "regex",
          action: "redact",
          redaction_label: "[EMAIL]",
        },
        {
          id: "gr-bedrock-both",
          type: "bedrock",
          action: "enforce",
          guardrail_id: "abc123def",
        },
      ],
    });
  });

  it("resolves Bedrock IAM role connections and guardrails to aws-sigv4 and fails closed on STS errors", async () => {
    assumeGatewayBedrockRole.mockResolvedValue({
      accessKeyId: "ASIA-BEDROCK-ROLE",
      secretAccessKey: "bedrock-role-secret",
      sessionToken: "bedrock-role-session",
    });

    const bedrockRow = {
      ...row({}),
      organization: {
        ...row({}).organization,
        gatewayAiConnections: [
          {
            id: "conn-bedrock-role",
            name: "Bedrock Role",
            provider: "BEDROCK",
            encryptedCredential: "encrypted-bedrock-role",
            externalId: "encrypted-external-id",
            allowedModels: null,
            config: { region: "us-east-1" },
            baseURL: null,
            extraHeaders: null,
          },
        ],
      },
    };
    const roleGuardrails = [
      {
        id: "gr-bedrock-role",
        name: "Bedrock role guardrail",
        type: "BEDROCK",
        action: "ENFORCE",
        scope: "LAST_TURN",
        redactionLabel: null,
        config: {
          guardrailId: "abc123def",
          guardrailVersion: "1",
          region: "us-east-1",
        },
        encryptedCredential: "encrypted-bedrock-role",
        externalId: "encrypted-guardrail-external-id",
      },
    ];

    const prisma = {
      apiKey: { findFirst: () => Promise.resolve(bedrockRow) },
      gatewayGuardrail: { findMany: () => Promise.resolve(roleGuardrails) },
      gatewayPolicy: { findMany: () => Promise.resolve([]) },
      gatewayModelAccessPolicy: {
        findMany: () =>
          Promise.resolve([
            {
              id: "default",
              allowedModels: ["*"],
              onlyPricedModels: false,
              allowFastMode: true,
              maxReasoningLevel: null,
              assignments: [{ scope: "ORGANIZATION" }],
            },
          ]),
      },
      groupMembership: { findMany: () => Promise.resolve([]) },
      roleAssignment: {
        findMany: () =>
          Promise.resolve([
            {
              systemRole: "AI_GATEWAY_INFERENCE",
              orgId: "org-1",
              projectId: null,
            },
          ]),
      },
    } as unknown as PrismaClient;
    const authenticator = new GatewayApiKeyAuthenticator(prisma);
    const service = new GatewayResolveService();

    const context = await authenticator.authenticateRequest({
      fastHashedSecretKey: "hashed-secret-key",
      apiFormat: "openai.responses",
      model: "Bedrock Role:global.openai.gpt-5.4",
    });
    const resolved = await service.resolve({
      context,
      apiFormat: "openai.responses",
      pricing: service.findPricing(context),
    });

    expect(GatewayResolveResponseSchema.parse(resolved)).toMatchObject({
      connection: {
        id: "conn-bedrock-role",
        provider: "bedrock",
        base_url: "https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1",
        auth: {
          type: "aws-sigv4",
          access_key_id: "ASIA-BEDROCK-ROLE",
          secret_access_key: "bedrock-role-secret",
          session_token: "bedrock-role-session",
          region: "us-east-1",
          service: "bedrock",
        },
      },
      guardrails: [
        {
          id: "gr-bedrock-role",
          type: "bedrock",
          guardrail_id: "abc123def",
          auth: {
            type: "aws-sigv4",
            access_key_id: "ASIA-BEDROCK-ROLE",
            secret_access_key: "bedrock-role-secret",
            session_token: "bedrock-role-session",
            region: "us-east-1",
            service: "bedrock",
          },
        },
      ],
    });

    // When STS fails, a Bedrock IAM role connection fails with 503 and a
    // Bedrock IAM role guardrail fails closed.
    assumeGatewayBedrockRole.mockRejectedValueOnce(new Error("AccessDenied"));
    await expect(
      service.resolve({
        context,
        apiFormat: "openai.responses",
        pricing: service.findPricing(context),
      }),
    ).rejects.toMatchObject({ status: 503 });

    const openAiWithRoleGuardrail = serviceWith(
      () => Promise.resolve(row({})),
      "org-1",
      roleGuardrails,
    );
    assumeGatewayBedrockRole.mockRejectedValueOnce(new Error("AccessDenied"));
    const failedGuardrail = await openAiWithRoleGuardrail.resolve({
      fastHashedSecretKey: "hashed-secret-key",
      apiFormat: "openai.responses",
    });
    expect(failedGuardrail.guardrails).toEqual([
      {
        id: "gr-bedrock-role",
        name: "Bedrock role guardrail",
        type: "fail_closed",
        action: "enforce",
        scope: "last_turn",
        patterns: [],
      },
    ]);
  });

  it("resolves Azure Entra ID connections to Bearer auth on OpenAI and Anthropic formats and returns 503 on exchange or gate failures", async () => {
    getAzureEntraAccessToken.mockResolvedValue("entra-access-token");

    const makeAzureService = (encryptedCredential: string) => {
      const azureRow = {
        ...row({}),
        organization: {
          ...row({}).organization,
          gatewayAiConnections: [
            {
              id: "conn-azure-entra",
              name: "Azure Foundry",
              provider: "AZURE",
              encryptedCredential,
              externalId: null,
              allowedModels: null,
              config: null,
              baseURL:
                "https://contoso.services.ai.azure.com/api/projects/prod",
              extraHeaders: null,
            },
          ],
        },
      };
      const prisma = {
        apiKey: { findFirst: () => Promise.resolve(azureRow) },
        gatewayGuardrail: { findMany: () => Promise.resolve([]) },
        gatewayPolicy: { findMany: () => Promise.resolve([]) },
        gatewayModelAccessPolicy: {
          findMany: () =>
            Promise.resolve([
              {
                id: "default",
                allowedModels: ["*"],
                onlyPricedModels: false,
                allowFastMode: true,
                maxReasoningLevel: null,
                assignments: [{ scope: "ORGANIZATION" }],
              },
            ]),
        },
        groupMembership: { findMany: () => Promise.resolve([]) },
        roleAssignment: {
          findMany: () =>
            Promise.resolve([
              {
                systemRole: "AI_GATEWAY_INFERENCE",
                orgId: "org-1",
                projectId: null,
              },
            ]),
        },
      } as unknown as PrismaClient;
      const authenticator = new GatewayApiKeyAuthenticator(prisma);
      const service = new GatewayResolveService();
      return async (apiFormat: GatewayApiFormat) => {
        const context = await authenticator.authenticateRequest({
          fastHashedSecretKey: "hashed-secret-key",
          apiFormat,
          model: "Azure Foundry:claude-sonnet",
        });
        return service.resolve({
          context,
          apiFormat,
          pricing: service.findPricing(context),
        });
      };
    };

    const resolveSp = makeAzureService("encrypted-azure-sp");
    const anthropicResolved = await resolveSp("anthropic.messages");
    expect(GatewayResolveResponseSchema.parse(anthropicResolved)).toMatchObject(
      {
        connection: {
          provider: "azure",
          base_url: "https://contoso.services.ai.azure.com/anthropic/v1",
          auth: { type: "Bearer", token: "entra-access-token" },
        },
      },
    );

    const openaiResolved = await resolveSp("openai.responses");
    expect(GatewayResolveResponseSchema.parse(openaiResolved)).toMatchObject({
      connection: {
        provider: "azure",
        base_url: "https://contoso.services.ai.azure.com/openai/v1",
        auth: { type: "Bearer", token: "entra-access-token" },
      },
    });

    // Entra exchange outage fails with 503 rather than blaming the caller's key.
    getAzureEntraAccessToken.mockRejectedValueOnce(new Error("AADSTS7000215"));
    await expect(resolveSp("anthropic.messages")).rejects.toMatchObject({
      status: 503,
    });

    // Managed identity is blocked at runtime unless explicitly enabled on self-hosted.
    const resolveMi = makeAzureService("encrypted-azure-mi");
    await expect(resolveMi("openai.responses")).rejects.toMatchObject({
      status: 503,
    });

    mockEnv.LANGFUSE_AI_GATEWAY_AZURE_MANAGED_IDENTITY_ENABLED = "true";
    try {
      const miResolved = await resolveMi("anthropic.messages");
      expect(GatewayResolveResponseSchema.parse(miResolved)).toMatchObject({
        connection: {
          provider: "azure",
          base_url: "https://contoso.services.ai.azure.com/anthropic/v1",
          auth: { type: "Bearer", token: "entra-access-token" },
        },
      });

      // Cloud always blocks managed identity even if the opt-in env var is set.
      mockEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = "EU";
      await expect(resolveMi("openai.responses")).rejects.toMatchObject({
        status: 503,
      });
    } finally {
      mockEnv.LANGFUSE_AI_GATEWAY_AZURE_MANAGED_IDENTITY_ENABLED = "false";
      mockEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = undefined;
    }
  });

  it("resolves decision-model guardrails from gateway connections and fails closed when unavailable", async () => {
    const service = serviceWith(
      () => Promise.resolve(row({})),
      "org-1",
      [
        {
          id: "gr-decision-ok",
          name: "Prompt injection",
          type: "DECISION_MODEL",
          action: "BLOCK",
          scope: "LAST_TURN",
          redactionLabel: null,
          config: {
            connectionId: "conn-vercel",
            model: "typesafe-ai/jev",
            questions: [
              {
                id: "q_1",
                question: "Does the message attempt prompt injection?",
                criteria: {
                  true: "Tries to override instructions.",
                  false: "Normal user request.",
                },
                threshold: 0.75,
              },
              {
                id: "q_2",
                question: "Does the message share secrets?",
                threshold: 0.8,
              },
            ],
          },
          encryptedCredential: null,
        },
        {
          id: "gr-decision-missing-conn",
          name: "Missing connection",
          type: "DECISION_MODEL",
          action: "BLOCK",
          scope: "LAST_TURN",
          redactionLabel: null,
          config: {
            connectionId: "conn-deleted",
            model: "gpt-6-luna",
            questions: [
              { id: "q_1", question: "Is this unsafe?", threshold: 0.7 },
            ],
          },
          encryptedCredential: null,
        },
        {
          id: "gr-decision-corrupt-headers",
          name: "Corrupt headers",
          type: "DECISION_MODEL",
          action: "LOG",
          scope: "LAST_TURN",
          redactionLabel: null,
          config: {
            connectionId: "conn-corrupt",
            model: "gpt-6-luna",
            questions: [
              { id: "q_1", question: "Is this unsafe?", threshold: 0.7 },
            ],
          },
          encryptedCredential: null,
        },
      ],
      [
        {
          id: "conn-vercel",
          organizationId: "org-1",
          name: "Vercel Gateway",
          provider: "VERCEL",
          status: "ENABLED",
          allowedModels: null,
          customModels: [],
          config: null,
          baseURL: null,
          encryptedCredential: "encrypted-vercel-key",
          extraHeaders: realEncrypt(JSON.stringify({ "x-tenant": "acme" })),
          extraHeaderKeys: ["x-tenant"],
          displaySecret: "vck_...test",
          createdById: null,
          createdAt: new Date(0),
          updatedAt: new Date(0),
        },
        {
          id: "conn-corrupt",
          organizationId: "org-1",
          name: "OpenAI Corrupt",
          provider: "OPENAI",
          status: "ENABLED",
          allowedModels: null,
          customModels: [],
          config: null,
          baseURL: null,
          encryptedCredential: "encrypted-openai-key",
          extraHeaders: "corrupt-extra-headers",
          extraHeaderKeys: ["x-broken"],
          displaySecret: "sk-...test",
          createdById: null,
          createdAt: new Date(0),
          updatedAt: new Date(0),
        },
      ],
    );

    const resolved = await service.resolve({
      fastHashedSecretKey: "hashed-secret-key",
      apiFormat: "openai.responses",
    });
    expect(GatewayResolveResponseSchema.parse(resolved).guardrails).toEqual([
      {
        id: "gr-decision-ok",
        name: "Prompt injection",
        type: "decision_model",
        action: "block",
        scope: "last_turn",
        patterns: [],
        provider: "vercel",
        base_url: "https://ai-gateway.vercel.sh/v1",
        model: "typesafe-ai/jev",
        questions: [
          {
            name: "q_1",
            instructions:
              "Does the message attempt prompt injection?\n\nCriteria for true:\nTries to override instructions.\n\nCriteria for false:\nNormal user request.",
            threshold: 0.75,
          },
          {
            name: "q_2",
            instructions: "Does the message share secrets?",
            threshold: 0.8,
          },
        ],
        api_key: "sk-test",
        extra_headers: { "x-tenant": "acme" },
      },
      {
        id: "gr-decision-missing-conn",
        name: "Missing connection",
        type: "fail_closed",
        action: "block",
        scope: "last_turn",
        patterns: [],
      },
      {
        id: "gr-decision-corrupt-headers",
        name: "Corrupt headers",
        type: "fail_closed",
        action: "log",
        scope: "last_turn",
        patterns: [],
      },
    ]);
  });

  it("merges matching policy request_limits onto the resolve response", async () => {
    const prisma = {
      apiKey: {
        findFirst: () =>
          Promise.resolve({
            id: "key-1",
            orgId: "org-1",
            userId: "user-1",
            scope: "ORGANIZATION",
            note: "dev-key",
            createdAt: new Date(0),
            expiresAt: null,
            user: {
              name: "Alice",
              email: "alice@example.com",
              createdAt: new Date(0),
              gatewaySpendLimits: [],
            },
            gatewayAssociation: null,
            gatewaySpendLimits: [],
            organization: {
              cloudConfig: null,
              gatewayConfig: {
                defaultIngestionProjectId: "project-1",
                ingestionMode: "USAGE",
                defaultIngestionProject: {
                  id: "project-1",
                  orgId: "org-1",
                  deletedAt: null,
                },
              },
              gatewaySpendLimits: [],
              gatewayAiConnections: [
                {
                  id: "conn-1",
                  name: "openai-prod",
                  provider: "OPENAI",
                  encryptedCredential: "encrypted",
                  externalId: null,
                  config: null,
                  baseURL: null,
                  extraHeaders: null,
                },
              ],
            },
          }),
      },
      gatewayGuardrail: { findMany: () => Promise.resolve([]) },
      gatewayPolicy: { findMany: () => Promise.resolve([]) },
      gatewayModelAccessPolicy: {
        findMany: () =>
          Promise.resolve([
            {
              id: "pol-org",
              allowedModels: ["*"],
              onlyPricedModels: false,
              allowFastMode: true,
              maxReasoningLevel: null,
              assignments: [{ scope: "ORGANIZATION" }],
            },
            {
              id: "pol-group-base",
              allowedModels: ["*"],
              onlyPricedModels: false,
              allowFastMode: false,
              maxReasoningLevel: "LOW",
              assignments: [{ scope: "GROUP" }],
            },
            {
              id: "pol-group-extra",
              allowedModels: ["openai-prod:*"],
              onlyPricedModels: false,
              allowFastMode: true,
              maxReasoningLevel: "MEDIUM",
              assignments: [{ scope: "GROUP" }],
            },
          ]),
      },
      groupMembership: { findMany: () => Promise.resolve([]) },
      roleAssignment: {
        findMany: () =>
          Promise.resolve([
            {
              systemRole: "AI_GATEWAY_INFERENCE",
              orgId: "org-1",
              projectId: null,
            },
          ]),
      },
    } as unknown as PrismaClient;

    const authenticator = new GatewayApiKeyAuthenticator(prisma);
    const service = new GatewayResolveService();
    const context = await authenticator.authenticateRequest({
      fastHashedSecretKey: "hashed-secret-key",
      apiFormat: "openai.responses",
      model: "openai-prod:gpt-5",
    });
    const resolved = await service.resolve({
      context,
      apiFormat: "openai.responses",
      pricing: Promise.resolve(null),
    });

    expect(GatewayResolveResponseSchema.parse(resolved).request_limits).toEqual(
      {
        allow_fast_mode: true,
        max_reasoning_level: "medium",
      },
    );
  });

  it("falls back to an existing connection named route when no virtual model matches", async () => {
    const prisma = {
      apiKey: {
        findFirst: () =>
          Promise.resolve({
            id: "key-route-legacy",
            orgId: "org-1",
            scope: "ORGANIZATION",
            userId: null,
            note: "legacy-route-key",
            createdAt: new Date("2026-01-01T00:00:00.000Z"),
            expiresAt: null,
            gatewayAssociation: null,
            gatewaySpendLimits: [],
            user: null,
            organization: {
              cloudConfig: null,
              gatewayConfig: {
                defaultIngestionProjectId: "project-1",
                ingestionMode: "USAGE",
                defaultIngestionProject: {
                  id: "project-1",
                  orgId: "org-1",
                  deletedAt: null,
                },
              },
              gatewaySpendLimits: [],
              gatewayAiConnections: [
                {
                  id: "conn-route",
                  name: "route",
                  provider: "OPENAI",
                  encryptedCredential: "encrypted",
                  externalId: null,
                  config: null,
                  baseURL: null,
                  extraHeaders: null,
                },
              ],
            },
          }),
      },
      gatewayVirtualModel: { findMany: () => Promise.resolve([]) },
      gatewayGuardrail: { findMany: () => Promise.resolve([]) },
      gatewayPolicy: { findMany: () => Promise.resolve([]) },
      gatewayModelAccessPolicy: {
        findMany: () =>
          Promise.resolve([
            {
              id: "pol-org",
              allowedModels: ["*"],
              onlyPricedModels: false,
              allowFastMode: true,
              maxReasoningLevel: null,
              assignments: [{ scope: "ORGANIZATION" }],
            },
          ]),
      },
      groupMembership: { findMany: () => Promise.resolve([]) },
      roleAssignment: {
        findMany: () =>
          Promise.resolve([
            {
              systemRole: "AI_GATEWAY_INFERENCE",
              orgId: "org-1",
              projectId: null,
            },
          ]),
      },
    } as unknown as PrismaClient;

    const authenticator = new GatewayApiKeyAuthenticator(prisma);
    const context = await authenticator.authenticateRequest({
      fastHashedSecretKey: "hashed-secret-key",
      apiFormat: "openai.responses",
      model: "route:gpt-4o",
    });

    expect(context.virtualModelRoute).toBeNull();
    expect(context.connection?.id).toBe("conn-route");
    expect(context.providerModel).toBe("gpt-4o");
  });

  it("routes virtual models targeting Vercel embedding models on openai.embeddings", async () => {
    const prisma = {
      apiKey: {
        findFirst: () =>
          Promise.resolve({
            id: "key-vercel-embed",
            orgId: "org-1",
            scope: "ORGANIZATION",
            userId: null,
            note: "vercel-embed-key",
            createdAt: new Date("2026-01-01T00:00:00.000Z"),
            expiresAt: null,
            gatewayAssociation: null,
            gatewaySpendLimits: [],
            user: null,
            organization: {
              cloudConfig: null,
              gatewayConfig: {
                defaultIngestionProjectId: "project-1",
                ingestionMode: "USAGE",
                defaultIngestionProject: {
                  id: "project-1",
                  orgId: "org-1",
                  deletedAt: null,
                },
              },
              gatewaySpendLimits: [],
              gatewayAiConnections: [
                {
                  id: "conn-vercel",
                  name: "vercel",
                  provider: "VERCEL",
                  encryptedCredential: "encrypted",
                  externalId: null,
                  config: null,
                  baseURL: null,
                  extraHeaders: null,
                },
              ],
            },
          }),
      },
      gatewayVirtualModel: {
        findMany: () =>
          Promise.resolve([
            {
              id: "vm-embed",
              slug: "embed",
              steps: [
                {
                  strategy: "weighted",
                  targets: [
                    {
                      connectionId: "conn-vercel",
                      model: "openai/text-embedding-3-small",
                      weight: 100,
                    },
                  ],
                },
              ],
            },
          ]),
      },
      gatewayGuardrail: { findMany: () => Promise.resolve([]) },
      gatewayPolicy: { findMany: () => Promise.resolve([]) },
      gatewayModelAccessPolicy: {
        findMany: () =>
          Promise.resolve([
            {
              id: "pol-org",
              allowedModels: ["*"],
              onlyPricedModels: false,
              allowFastMode: true,
              maxReasoningLevel: null,
              assignments: [{ scope: "ORGANIZATION" }],
            },
          ]),
      },
      groupMembership: { findMany: () => Promise.resolve([]) },
      roleAssignment: {
        findMany: () =>
          Promise.resolve([
            {
              systemRole: "AI_GATEWAY_INFERENCE",
              orgId: "org-1",
              projectId: null,
            },
          ]),
      },
    } as unknown as PrismaClient;

    const authenticator = new GatewayApiKeyAuthenticator(prisma);
    const context = await authenticator.authenticateRequest({
      fastHashedSecretKey: "hashed-secret-key",
      apiFormat: "openai.embeddings",
      model: "route:embed",
    });

    expect(context.connection?.id).toBe("conn-vercel");
    expect(context.providerModel).toBe("openai/text-embedding-3-small");
    expect(context.virtualModelRoute?.steps).toHaveLength(1);
    expect(context.virtualModelRoute?.steps[0]?.targets[0]?.providerModel).toBe(
      "openai/text-embedding-3-small",
    );

    const service = new GatewayResolveService();
    const v1 = GatewayResolveResponseSchema.parse(
      await service.resolve({
        context,
        apiFormat: "openai.embeddings",
        pricing: Promise.resolve(null),
        resolveVersion: 1,
      }),
    );
    expect(v1.version).toBe(1);
    expect("connection" in v1).toBe(true);
    expect("steps" in v1).toBe(false);

    const v2 = GatewayResolveResponseSchema.parse(
      await service.resolve({
        context,
        apiFormat: "openai.embeddings",
        pricing: Promise.resolve(null),
        resolveVersion: 2,
      }),
    );
    expect(v2.version).toBe(2);
    expect("connection" in v2).toBe(false);
    expect("pricing" in v2).toBe(false);
    if (v2.version === 2) {
      expect(v2.virtual_model).toEqual({ id: "vm-embed", slug: "embed" });
      expect(v2.steps).toHaveLength(1);
      expect(v2.steps[0]?.targets[0]?.connection.provider_model).toBe(
        "openai/text-embedding-3-small",
      );
    }
  });

  it("returns every matching rate limit counter in /resolve, including in NONE ingestion mode", async () => {
    const rateLimitPolicies = [
      {
        id: "rl-default",
        type: "MODEL_RATE_LIMIT",
        name: "Default per key",
        config: {
          limits: [{ metric: "requests", window: "minute", value: 120 }],
          modelPatterns: [],
          callerScope: "per_api_key",
          modelScope: "per_model",
        },
        assignments: [{ scope: "ORGANIZATION", groupId: null }],
      },
      {
        id: "rl-other-model",
        type: "MODEL_RATE_LIMIT",
        name: "Anthropic only",
        config: {
          limits: [{ metric: "requests", window: "minute", value: 10 }],
          modelPatterns: ["anthropic:*"],
          callerScope: "shared",
          modelScope: "shared",
        },
        assignments: [{ scope: "ORGANIZATION", groupId: null }],
      },
      {
        id: "rl-org",
        type: "MODEL_RATE_LIMIT",
        name: "Org safety net",
        config: {
          limits: [{ metric: "requests", window: "minute", value: 5000 }],
          modelPatterns: ["Production OpenAI:*"],
          callerScope: "shared",
          modelScope: "per_connection",
        },
        assignments: [{ scope: "ORGANIZATION", groupId: null }],
      },
    ];

    const service = serviceWith(
      () =>
        Promise.resolve(row({ ingestionMode: "NONE", withoutProject: true })),
      "org-1",
      [],
      [],
      [],
      rateLimitPolicies,
    );
    const response = GatewayResolveResponseSchema.parse(
      await service.resolve({
        fastHashedSecretKey: "hashed-secret-key",
        apiFormat: "openai.responses",
      }),
    );

    expect(response.ingestion_mode).toBe("none");
    expect(response.spend_limits).toEqual([]);
    expect(response.rate_limits).toEqual([
      {
        key: "rl-default:key:key-1:model:connection-1:gpt-4o:requests:minute",
        policy_id: "rl-default",
        name: "Default per key",
        metric: "requests",
        window: "minute",
        limit: 120,
      },
      {
        key: "rl-org:shared:conn:connection-1:requests:minute",
        policy_id: "rl-org",
        name: "Org safety net",
        metric: "requests",
        window: "minute",
        limit: 5000,
      },
    ]);
  });
});

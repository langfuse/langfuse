import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TRACE_TRANSCRIPT_MAX_CHARACTERS } from "@langfuse/shared/src/server";
import type * as SharedServer from "@langfuse/shared/src/server";
import type * as TopicsServer from "@langfuse/shared/topics/server";
import { appRouter } from "@/src/server/api/root";
import { createInnerTRPCContext } from "@/src/server/api/trpc";
import { env } from "@/src/env.mjs";
import {
  getFeaturePreviewOptOutFlag,
  parseFlagsWithOrganizationDefaults,
} from "@/src/features/feature-flags/utils";
import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { testFeatureFlags } from "@/src/__tests__/fixtures/feature-flags";
import { type Session } from "next-auth";
import { type ProjectScope } from "@langfuse/shared";
import { OrganizationId, ProjectId, SystemRoleId } from "@langfuse/shared/rbac";
import { type Policy } from "@/src/features/rbac/types";

const mocks = vi.hoisted(() => {
  process.env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = "EU";
  return {
    getObservationsForTraceFromEventsTable: vi.fn(async () => ({
      observations: [],
      totalCount: 0,
    })),
    getTraceByIdFromEventsTable: vi.fn(async () => ({
      id: "trace-id",
      projectId: "project-id",
      timestamp: new Date("2026-01-01"),
      public: false,
      sessionId: null,
      input: null,
      output: null,
    })),
    loadTopicTranscript: vi.fn(),
    getObservationsWithIOForSessionFromEvents: vi.fn(async () => ({
      observations: [],
    })),
  };
});

vi.mock("@langfuse/shared/src/server", async (importOriginal) => ({
  ...(await importOriginal<typeof SharedServer>()),
  getObservationsForTraceFromEventsTable:
    mocks.getObservationsForTraceFromEventsTable,
  getTraceByIdFromEventsTable: mocks.getTraceByIdFromEventsTable,
  getObservationsWithIOForSessionFromEvents:
    mocks.getObservationsWithIOForSessionFromEvents,
}));

vi.mock("@langfuse/shared/topics/server", async (importOriginal) => ({
  ...(await importOriginal<typeof TopicsServer>()),
  loadTopicTranscript: mocks.loadTopicTranscript,
}));

function createCaller({
  email,
  flags,
  defaults,
  role = "MEMBER",
  sessionEvals = false,
  environment,
  deniedScopes = [],
}: {
  email: string;
  flags: string[];
  defaults: string[];
  role?: "OWNER" | "ADMIN" | "MEMBER" | "VIEWER" | "NONE";
  sessionEvals?: boolean;
  environment?: Partial<Session["environment"]>;
  deniedScopes?: ProjectScope[];
}) {
  const session = createSession({
    user: {
      id: "user-id",
      name: "Test User",
      email,
      featureFlags: testFeatureFlags({ sessionTranscriptEvals: sessionEvals }),
    },
    organizations: [
      {
        id: "org-id",
        role,
        featureFlags: parseFlagsWithOrganizationDefaults(flags, defaults, {
          v4BetaEnabled: true,
        }),
        projects: [
          { id: "project-id", role, sessionEvalsEnabled: sessionEvals },
        ],
      },
    ],
    environment,
  });
  const deny: Policy = {
    id: "deny",
    tenantId: OrganizationId("org-id"),
    roleId: SystemRoleId(role),
    effect: "DENY",
    actions: deniedScopes,
    resources: [ProjectId("project-id")],
  };
  return appRouter.createCaller(
    createInnerTRPCContext({
      session: {
        ...session,
        policies: session.policies.map((policies) => [...policies, deny]),
      },
      headers: {},
    }),
  );
}

describe("events transcript access", () => {
  const originalExperimentalFeatures =
    env.LANGFUSE_ENABLE_EXPERIMENTAL_FEATURES;
  const originalWriteMode = env.LANGFUSE_MIGRATION_V4_WRITE_MODE;
  const originalCloudRegion = env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION;
  beforeEach(() => {
    mocks.getObservationsForTraceFromEventsTable.mockClear();
    mocks.getTraceByIdFromEventsTable.mockClear();
    mocks.loadTopicTranscript.mockReset();
    mocks.getObservationsWithIOForSessionFromEvents.mockClear();
    Object.assign(env, {
      LANGFUSE_ENABLE_EXPERIMENTAL_FEATURES: "false",
      LANGFUSE_MIGRATION_V4_WRITE_MODE: "events_only",
    });
  });

  afterEach(() => {
    Object.assign(env, {
      LANGFUSE_ENABLE_EXPERIMENTAL_FEATURES: originalExperimentalFeatures,
      LANGFUSE_MIGRATION_V4_WRITE_MODE: originalWriteMode,
      NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: originalCloudRegion,
    });
  });

  it.each([
    {
      name: "user preview",
      flags: ["sessionViewV2", "sessionViewV2Timeline"],
      defaults: [],
      allowed: true,
    },
    { name: "default preview", flags: [], defaults: [], allowed: true },
    {
      name: "organization default",
      flags: [],
      defaults: ["sessionViewV2", "sessionViewV2Timeline"],
      allowed: true,
    },
    {
      name: "external user opt-out without evaluator access on self-hosted",
      email: "user@example.com",
      flags: [getFeaturePreviewOptOutFlag("sessionViewV2Timeline")],
      defaults: ["sessionViewV2", "sessionViewV2Timeline"],
      role: "NONE" as const,
      selfHosted: true,
      allowed: false,
    },
    {
      name: "trace evals access on self-hosted despite the opt-out",
      email: "user@example.com",
      flags: [getFeaturePreviewOptOutFlag("sessionViewV2Timeline")],
      defaults: [],
      selfHosted: true,
      allowed: true,
    },
    {
      name: "staff access without the timeline preview",
      email: "member@clickhouse.com",
      flags: [getFeaturePreviewOptOutFlag("sessionViewV2Timeline")],
      defaults: [],
      allowed: true,
    },
  ])("transcriptByTraceId respects $name", async (testCase) => {
    const {
      flags,
      defaults,
      allowed,
      email = "user@example.com",
      role,
      selfHosted = false,
    } = testCase;
    if (selfHosted) {
      Object.assign(env, { NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: undefined });
    }
    const result = createCaller({
      email,
      flags,
      defaults,
      role,
    }).events.transcriptByTraceId({
      context: "session",
      projectId: "project-id",
      traceId: "trace-id",
    });
    if (!allowed) {
      await expect(result).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(
        mocks.getObservationsForTraceFromEventsTable,
      ).not.toHaveBeenCalled();
      return;
    }
    await expect(result).resolves.toEqual({
      transcript: null,
      cutoff: false,
    });
    expect(mocks.getObservationsForTraceFromEventsTable).toHaveBeenCalledTimes(
      2,
    );
  });

  it("transcriptByTraceId checks TRACE_TRANSCRIPT_MAX_CHARACTERS only when requested and matches worker issue capping", async () => {
    const startTime = new Date("2026-01-01T00:00:00.000Z");
    const makeGeneration = (content: string) => ({
      id: "generation-1",
      traceId: "trace-id",
      parentObservationId: null,
      type: "GENERATION" as const,
      name: "chat",
      startTime,
      endTime: startTime,
      input: [{ role: "user", content: "Summarize" }],
      output: [{ role: "assistant", content }],
      metadata: {},
    });

    const caller = createCaller({
      email: "user@example.com",
      flags: [],
      defaults: [],
    });

    const smallGeneration = makeGeneration("short answer");
    mocks.getObservationsForTraceFromEventsTable.mockResolvedValue({
      observations: [smallGeneration] as never,
      totalCount: 1,
    });
    const uncheckedResult = await caller.events.transcriptByTraceId({
      context: "other",
      projectId: "project-id",
      traceId: "trace-id",
    });
    expect(uncheckedResult.tooLarge).toBeUndefined();
    expect(uncheckedResult.transcript).not.toBeNull();

    const smallResult = await caller.events.transcriptByTraceId({
      context: "other",
      projectId: "project-id",
      traceId: "trace-id",
      checkSizeLimit: true,
    });
    expect(smallResult.tooLarge).toBe(false);
    expect(smallResult.transcript).not.toBeNull();

    const oversizedGeneration = makeGeneration(
      "x".repeat(TRACE_TRANSCRIPT_MAX_CHARACTERS + 1),
    );
    mocks.getObservationsForTraceFromEventsTable.mockResolvedValue({
      observations: [oversizedGeneration] as never,
      totalCount: 1,
    });
    const oversizedResult = await caller.events.transcriptByTraceId({
      context: "other",
      projectId: "project-id",
      traceId: "trace-id",
      checkSizeLimit: true,
    });
    expect(oversizedResult.tooLarge).toBe(true);
    expect(oversizedResult.transcript).toBeNull();

    // Worker truncates observation statusMessage to 1,000 chars in executionIssues
    // and does not attach statusMessage onto transcript messages.
    const longWarningTool = {
      id: "tool-1",
      traceId: "trace-id",
      parentObservationId: null,
      type: "TOOL" as const,
      name: "search",
      startTime,
      endTime: startTime,
      level: "WARNING" as const,
      statusMessage: "w".repeat(TRACE_TRANSCRIPT_MAX_CHARACTERS + 1),
      input: { query: "status" },
      output: { ok: true },
      metadata: {},
    };
    mocks.getObservationsForTraceFromEventsTable.mockResolvedValue({
      observations: [smallGeneration, longWarningTool] as never,
      totalCount: 2,
    });
    const toolWarningResult = await caller.events.transcriptByTraceId({
      context: "other",
      projectId: "project-id",
      traceId: "trace-id",
      checkSizeLimit: true,
    });
    expect(toolWarningResult.tooLarge).toBe(false);
    expect(toolWarningResult.transcript).not.toBeNull();
  });

  it.each([
    { name: "a session evals project", sessionEvals: true, allowed: true },
    { name: "a project without session evals", allowed: false },
    {
      name: "a legacy write mode deployment",
      sessionEvals: true,
      environment: { v4WriteMode: "legacy" as const },
      allowed: false,
    },
    {
      name: "a role without sessions:read",
      sessionEvals: true,
      deniedScopes: ["sessions:read" as const],
      allowed: false,
    },
  ])(
    "transcriptBySessionId is gated for $name",
    async ({ sessionEvals, environment, deniedScopes, allowed }) => {
      const input = {
        projectId: "project-id",
        sessionId: "session-id",
        timestamp: new Date("2026-01-01T00:00:00.000Z"),
      };
      const result = createCaller({
        email: "user@example.com",
        flags: [],
        defaults: [],
        sessionEvals,
        environment,
        deniedScopes,
      }).events.transcriptBySessionId(input);
      if (!allowed) {
        await expect(result).rejects.toMatchObject({ code: "FORBIDDEN" });
        expect(
          mocks.getObservationsWithIOForSessionFromEvents,
        ).not.toHaveBeenCalled();
        return;
      }
      await expect(result).resolves.toEqual({
        transcript: null,
        unavailableReason: "no_messages",
      });
      expect(
        mocks.getObservationsWithIOForSessionFromEvents,
      ).toHaveBeenCalledExactlyOnceWith(input);
    },
  );

  it.each([
    {
      name: "project member with topics:read",
      email: "user@example.com",
      role: "MEMBER" as const,
      allowed: true,
    },
    {
      name: "project viewer with topics:read",
      email: "viewer@example.com",
      role: "VIEWER" as const,
      allowed: true,
    },
    {
      name: "role without topics:read",
      email: "member@clickhouse.com",
      role: "NONE" as const,
      allowed: false,
    },
  ])(
    "topicsTranscriptByTraceId checks topics:read for $name",
    async ({ email, role, allowed }) => {
      const at = new Date("2026-01-01T00:00:00.000Z");
      mocks.loadTopicTranscript.mockResolvedValue({
        transcript: {
          threads: [
            {
              conversationHistory: [],
              currentTurn: {
                nestingLevel: 0,
                observations: [{ id: "generation", traceId: "trace-id" }],
                messages: [
                  {
                    observationId: "generation",
                    traceId: "trace-id",
                    startTime: at,
                    endTime: at,
                    role: "user",
                    source: "input",
                    parts: [{ type: "text", text: "Run the tests" }],
                  },
                ],
              },
            },
          ],
        },
        executionIssues: [
          {
            observationId: "tool",
            traceId: "trace-id",
            type: "TOOL",
            name: "bash",
            level: "ERROR",
            statusMessage: "exit code 1",
            startTime: at,
          },
        ],
      });
      const result = createCaller({
        email,
        role,
        flags: [],
        defaults: [],
      }).events.topicsTranscriptByTraceId({
        projectId: "project-id",
        traceId: "trace-id",
      });
      if (!allowed) {
        await expect(result).rejects.toMatchObject({ code: "FORBIDDEN" });
        expect(mocks.loadTopicTranscript).not.toHaveBeenCalled();
        return;
      }
      const { text, hasContent, tooLarge } = await result;
      expect({ hasContent, tooLarge }).toEqual({
        hasContent: true,
        tooLarge: false,
      });
      expect(text).toContain("[user · request] Run the tests");
      expect(text).toContain("[error TOOL bash] exit code 1");
    },
  );

  it("topicsTranscriptByTraceId returns empty transcript when trace has no v4 event rows", async () => {
    mocks.getTraceByIdFromEventsTable.mockResolvedValueOnce(null as never);
    mocks.loadTopicTranscript.mockResolvedValue({
      transcript: null,
      executionIssues: [],
    });

    const result = await createCaller({
      email: "user@example.com",
      role: "MEMBER",
      flags: [],
      defaults: [],
    }).events.topicsTranscriptByTraceId({
      projectId: "project-id",
      traceId: "legacy-only-trace-id",
    });

    expect(result).toEqual({
      text: null,
      hasContent: false,
      tooLarge: false,
    });
    expect(mocks.getTraceByIdFromEventsTable).not.toHaveBeenCalled();
  });
});

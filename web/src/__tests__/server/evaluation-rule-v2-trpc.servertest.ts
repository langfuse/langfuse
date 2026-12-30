import { randomUUID } from "node:crypto";
import type { Session } from "next-auth";
import { EvalTargetObject, type FilterState } from "@langfuse/shared";
import {
  JobConfigState,
  prisma,
  type Prisma,
  type Role,
} from "@langfuse/shared/src/db";
import {
  createEvent,
  createEventsCh,
  createOrgProjectAndApiKey,
  redis,
} from "@langfuse/shared/src/server";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { env } from "@/src/env.mjs";
import { evaluatorRouter } from "@/src/features/evals/v2/server/evaluators/evaluatorRouter";
import {
  createInnerTRPCContext,
  createTRPCRouter,
} from "@/src/server/api/trpc";
import { testFeatureFlags } from "@/src/__tests__/fixtures/feature-flags";
import { createSession } from "@/src/__tests__/fixtures/session-factory";

const testRouter = createTRPCRouter({ evalsV2: evaluatorRouter });

const orgIds: string[] = [];
let projectId = "";
let otherProjectId = "";
let userId = "";
let firstOrg: { id: string; name: string };
let firstProject: { id: string; name: string; createdAt: Date };
let caller: ReturnType<typeof testRouter.createCaller>;

function callerFor(callerSession: Session) {
  const ctx = createInnerTRPCContext({
    session: callerSession,
    headers: {},
  });
  return testRouter.createCaller({ ...ctx, prisma });
}

function sessionWithProjectRole(
  role: Role,
  environment: Partial<Session["environment"]> = {},
  { sessionEvals = false }: { sessionEvals?: boolean } = {},
) {
  return createSession({
    user: {
      id: userId,
      name: "Rule tester",
      canCreateOrganizations: false,
      v4BetaEnabled: false,
      featureFlags: testFeatureFlags({ sessionTranscriptEvals: sessionEvals }),
    },
    organizations: [
      {
        id: firstOrg.id,
        role: "OWNER",
        name: firstOrg.name,
        aiFeaturesEnabled: true,
        projects: [
          {
            id: firstProject.id,
            role,
            name: firstProject.name,
            createdAt: firstProject.createdAt.toISOString(),
            sessionEvalsEnabled: sessionEvals,
          },
        ],
      },
    ],
    environment: { selfHostedInstancePlan: "cloud:hobby", ...environment },
  });
}

function experimentDatasetRule(
  ruleProjectId: string,
  name: string,
  datasetId: string,
) {
  return {
    projectId: ruleProjectId,
    name,
    status: JobConfigState.ACTIVE,
    targetObject: EvalTargetObject.EVENT,
    filter: [
      {
        column: "isExperimentItemRootSpan",
        type: "boolean",
        operator: "=",
        value: true,
      },
      {
        column: "experimentDatasetId",
        type: "stringOptions",
        operator: "any of",
        value: [datasetId],
      },
    ],
    sampling: 1,
    delay: 0,
    timeScope: ["NEW"],
  };
}

beforeAll(async () => {
  const [first, second] = await Promise.all([
    createOrgProjectAndApiKey(),
    createOrgProjectAndApiKey(),
  ]);
  projectId = first.project.id;
  otherProjectId = second.project.id;
  orgIds.push(first.org.id, second.org.id);
  userId = randomUUID();
  await prisma.user.create({
    data: { id: userId, name: "Rule tester", email: `${userId}@test.dev` },
  });

  firstOrg = first.org;
  firstProject = first.project;
  caller = callerFor(sessionWithProjectRole("ADMIN"));
});

afterEach(async () => {
  await prisma.evaluationRule.deleteMany({
    where: { projectId: { in: [projectId, otherProjectId] } },
  });
  await prisma.evaluator.deleteMany({
    where: { projectId: { in: [projectId, otherProjectId] } },
  });
});

afterAll(async () => {
  await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
  await prisma.user.deleteMany({ where: { id: userId } });
});

const threadsMapping = [
  {
    templateVariable: "output",
    selectedColumnId: "threads",
    jsonSelector: null,
  },
];

function createEvaluator(
  name: string,
  variableMapping: Prisma.InputJsonValue = [
    { templateVariable: "output", selectedColumnId: "output" },
  ],
) {
  return prisma.evaluator.create({
    data: {
      projectId,
      name,
      type: "LLM_AS_JUDGE",
      versions: {
        create: {
          version: 1,
          prompt: "Judge {{output}}",
          vars: ["output"],
          variableMapping,
        },
      },
    },
  });
}

function ruleInput(evaluatorId?: string) {
  return {
    projectId,
    name: "Transport rule",
    filter: [],
    sampling: 1,
    enabled: true as const,
    evaluatorAssignments: evaluatorId
      ? [{ evaluatorId, variableMapping: null }]
      : [],
  };
}

describe("evaluation rule v2 tRPC", () => {
  it("supports the rule lifecycle", async () => {
    const evaluator = await createEvaluator("Transport evaluator");
    const created = await caller.evalsV2.rules.create(ruleInput(evaluator.id));
    const updated = await caller.evalsV2.rules.update({
      projectId,
      ruleId: created.id,
      name: "Updated transport rule",
      sampling: 0.5,
    });
    const listed = await caller.evalsV2.rules.list({ projectId });

    expect(updated).toMatchObject({
      id: created.id,
      name: "Updated transport rule",
      sampling: 0.5,
    });
    expect(listed).toMatchObject({
      rules: [expect.objectContaining({ id: created.id })],
      totalItems: 1,
    });

    await expect(
      caller.evalsV2.rules.delete({ projectId, ruleId: created.id }),
    ).resolves.toEqual({ success: true });
    await expect(
      caller.evalsV2.rules.get({ projectId, ruleId: created.id }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("filters the rule table to rules that require an upgrade", async () => {
    await Promise.all([
      prisma.evaluationRule.create({
        data: {
          projectId,
          name: "Actionable trace rule",
          status: JobConfigState.ACTIVE,
          targetObject: EvalTargetObject.TRACE,
          filter: [],
          sampling: 1,
          delay: 0,
          timeScope: ["NEW"],
        },
      }),
      prisma.evaluationRule.create({
        data: {
          projectId,
          name: "Backfill-only trace rule",
          status: JobConfigState.ACTIVE,
          targetObject: EvalTargetObject.TRACE,
          filter: [],
          sampling: 1,
          delay: 0,
          timeScope: ["EXISTING"],
        },
      }),
      prisma.evaluationRule.create({
        data: {
          projectId,
          name: "Inactive trace rule",
          status: JobConfigState.INACTIVE,
          targetObject: EvalTargetObject.TRACE,
          filter: [],
          sampling: 1,
          delay: 0,
          timeScope: ["NEW"],
        },
      }),
      prisma.evaluationRule.create({
        data: {
          projectId,
          name: "Modern observation rule",
          status: JobConfigState.ACTIVE,
          targetObject: EvalTargetObject.EVENT,
          filter: [],
          sampling: 1,
          delay: 0,
          timeScope: ["NEW"],
        },
      }),
    ]);

    const listed = await caller.evalsV2.rules.list({
      projectId,
      filter: [
        {
          column: "upgradeRequired",
          type: "boolean",
          operator: "=",
          value: true,
        },
      ],
    });

    expect(listed.rules.map(({ name }) => name)).toEqual([
      "Actionable trace rule",
    ]);
    expect(listed.totalItems).toBe(1);
  });

  it("lists every experiment rule scoped to a dataset, beyond the newest page", async () => {
    const datasetId = randomUUID();
    const datasetCondition = (column: string, value: string[]) => ({
      column,
      type: "stringOptions",
      operator: "any of",
      value,
    });
    const experimentRoot = {
      column: "isExperimentItemRootSpan",
      type: "boolean",
      operator: "=",
      value: true,
    };
    const storedRule = (
      name: string,
      filter: Prisma.InputJsonValue,
      createdAt: Date,
      targetObject: EvalTargetObject = EvalTargetObject.EVENT,
    ) => ({
      projectId,
      name,
      status: JobConfigState.ACTIVE,
      targetObject,
      filter,
      sampling: 1,
      delay: 0,
      timeScope: ["NEW"],
      createdAt,
    });
    const older = new Date(Date.now() - 60_000);
    await prisma.evaluationRule.createMany({
      data: [
        storedRule(
          "Form rule",
          [
            experimentRoot,
            datasetCondition("experimentDatasetId", [datasetId]),
          ],
          older,
        ),
        storedRule(
          "Rule with extra condition",
          [
            experimentRoot,
            datasetCondition("experimentDatasetId", [datasetId, "other"]),
            { column: "name", type: "string", operator: "=", value: "answer" },
          ],
          older,
        ),
        storedRule(
          "Legacy experiment rule",
          [datasetCondition("Dataset", [datasetId])],
          older,
          EvalTargetObject.EXPERIMENT,
        ),
        storedRule(
          "Observation rule without experiment condition",
          [datasetCondition("experimentDatasetId", [datasetId])],
          older,
        ),
        storedRule(
          "Other dataset",
          [experimentRoot, datasetCondition("experimentDatasetId", ["other"])],
          older,
        ),
        ...Array.from({ length: 100 }, (_, index) =>
          storedRule(`Newer unrelated rule ${index}`, [], new Date()),
        ),
      ],
    });

    const rules = await caller.evalsV2.rules.listForExperimentDataset({
      projectId,
      datasetId,
    });

    expect(rules.map(({ name }) => name).sort()).toEqual([
      "Form rule",
      "Legacy experiment rule",
      "Rule with extra condition",
    ]);
  });

  describe("listForExperimentDataset access", () => {
    it("lists only the caller's rules when another project has a rule for the same dataset", async () => {
      const datasetId = randomUUID();
      await prisma.evaluationRule.createMany({
        data: [
          experimentDatasetRule(projectId, "Own dataset rule", datasetId),
          experimentDatasetRule(
            otherProjectId,
            "Foreign dataset rule",
            datasetId,
          ),
        ],
      });

      const rules = await caller.evalsV2.rules.listForExperimentDataset({
        projectId,
        datasetId,
      });

      expect(rules.map(({ name }) => name)).toEqual(["Own dataset rule"]);
    });

    it("rejects a project member without evaluationRule:read", async () => {
      const datasetId = randomUUID();
      await prisma.evaluationRule.create({
        data: experimentDatasetRule(projectId, "Own dataset rule", datasetId),
      });

      await expect(
        callerFor(
          sessionWithProjectRole("NONE"),
        ).evalsV2.rules.listForExperimentDataset({ projectId, datasetId }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    });
  });

  it("creates a disabled rule", async () => {
    await expect(
      caller.evalsV2.rules.create({ ...ruleInput(), enabled: false }),
    ).resolves.toMatchObject({ enabled: false });
  });

  it("rejects unsupported filters when creating a rule", async () => {
    await expect(
      caller.evalsV2.rules.create({
        ...ruleInput(),
        filter: [
          {
            column: "totalCost",
            type: "number",
            operator: ">",
            value: 0.01,
          },
        ],
      }),
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: expect.stringContaining(
        'Filter column "totalCost" is not supported',
      ),
    });
    await expect(
      prisma.evaluationRule.count({ where: { projectId } }),
    ).resolves.toBe(0);
  });

  it("supports attaching with activation and detaching an evaluator", async () => {
    const [first, second] = await Promise.all([
      createEvaluator("First transport evaluator"),
      createEvaluator("Second transport evaluator"),
    ]);
    const rule = await caller.evalsV2.rules.create({
      ...ruleInput(first.id),
      enabled: false,
    });
    const attached = await caller.evalsV2.rules.attach({
      projectId,
      ruleId: rule.id,
      evaluatorId: second.id,
      variableMapping: [
        { templateVariable: "output", selectedColumnId: "input" },
      ],
      enableRule: true,
    });

    expect(attached.enabled).toBe(true);
    expect(attached.assignments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ evaluatorId: second.id }),
      ]),
    );
    await expect(
      caller.evalsV2.rules.detach({
        projectId,
        ruleId: rule.id,
        evaluatorId: second.id,
      }),
    ).resolves.toMatchObject({
      assignments: [expect.objectContaining({ evaluatorId: first.id })],
    });
  });

  it("hides session rules without session evals access and manages them with it", async () => {
    const rule = await prisma.evaluationRule.create({
      data: {
        projectId,
        name: "Session rule",
        status: JobConfigState.INACTIVE,
        targetObject: EvalTargetObject.SESSION_TRANSCRIPT,
        filter: [],
        sampling: 1,
        delay: 0,
        timeScope: ["NEW"],
      },
    });
    await expect(caller.evalsV2.rules.list({ projectId })).resolves.toEqual({
      rules: [],
      totalItems: 0,
    });
    await expect(
      caller.evalsV2.rules.delete({ projectId, ruleId: rule.id }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    const sessionEvalsCaller = callerFor(
      sessionWithProjectRole("ADMIN", {}, { sessionEvals: true }),
    );
    await expect(
      sessionEvalsCaller.evalsV2.rules.list({
        projectId,
        targetObjects: [EvalTargetObject.SESSION_TRANSCRIPT],
      }),
    ).resolves.toMatchObject({
      rules: [expect.objectContaining({ id: rule.id })],
      totalItems: 1,
    });
    const filter: FilterState = [
      {
        type: "stringOptions",
        column: "traceName",
        operator: "any of",
        value: ["checkout"],
      },
    ];
    await expect(
      sessionEvalsCaller.evalsV2.rules.update({
        projectId,
        ruleId: rule.id,
        filter,
      }),
    ).resolves.toMatchObject({
      targetObject: EvalTargetObject.SESSION_TRANSCRIPT,
      filter,
    });
    await expect(
      sessionEvalsCaller.evalsV2.rules.delete({ projectId, ruleId: rule.id }),
    ).resolves.toEqual({ success: true });
    await expect(
      prisma.evaluationRule.count({ where: { id: rule.id } }),
    ).resolves.toBe(0);
  });

  describe("session rule creation", () => {
    let sessionEvalsCaller: ReturnType<typeof callerFor>;

    beforeAll(() => {
      sessionEvalsCaller = callerFor(
        sessionWithProjectRole("ADMIN", {}, { sessionEvals: true }),
      );
    });

    it("creates a threads-mapped session rule only with session evals access", async () => {
      const evaluator = await createEvaluator("Session evaluator");
      const sessionRuleInput = {
        ...ruleInput(),
        targetObject: EvalTargetObject.SESSION_TRANSCRIPT,
        evaluatorAssignments: [
          { evaluatorId: evaluator.id, variableMapping: threadsMapping },
        ],
      };

      await expect(
        caller.evalsV2.rules.createSessionTranscriptRule(sessionRuleInput),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        sessionEvalsCaller.evalsV2.rules.createSessionTranscriptRule(
          sessionRuleInput,
        ),
      ).resolves.toMatchObject({
        targetObject: EvalTargetObject.SESSION_TRANSCRIPT,
        enabled: true,
        assignments: [
          expect.objectContaining({
            evaluatorId: evaluator.id,
            variableMapping: threadsMapping,
          }),
        ],
      });
    });

    it("creates a session rule with a code evaluator", async () => {
      const codeEvaluator = await prisma.evaluator.create({
        data: {
          projectId,
          name: "Session code evaluator",
          type: "CODE",
          versions: {
            create: {
              version: 1,
              sourceCode: "function evaluate() { return { scores: [] }; }",
              sourceCodeLanguage: "TYPESCRIPT",
            },
          },
        },
      });

      await expect(
        sessionEvalsCaller.evalsV2.rules.createSessionTranscriptRule({
          ...ruleInput(codeEvaluator.id),
          targetObject: EvalTargetObject.SESSION_TRANSCRIPT,
        }),
      ).resolves.toMatchObject({
        targetObject: EvalTargetObject.SESSION_TRANSCRIPT,
        assignments: [
          expect.objectContaining({
            evaluatorId: codeEvaluator.id,
            variableMapping: null,
          }),
        ],
      });
    });

    it("suggests a name and creates a rule from evaluator filters for sessions only with session evals access", async () => {
      const evaluator = await createEvaluator(
        "Session evaluator",
        threadsMapping,
      );
      const sessionTarget = {
        projectId,
        filter: [],
        sampling: 1,
        targetObject: EvalTargetObject.SESSION_TRANSCRIPT,
      };

      await expect(
        caller.evalsV2.rules.suggestName(sessionTarget),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        caller.evalsV2.rules.createOrAttachFromEvaluatorFilters({
          ...sessionTarget,
          evaluatorId: evaluator.id,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // The test organization has AI features disabled, so no name is generated.
      await expect(
        sessionEvalsCaller.evalsV2.rules.suggestName(sessionTarget),
      ).resolves.toBeNull();
      await expect(
        sessionEvalsCaller.evalsV2.rules.createOrAttachFromEvaluatorFilters({
          ...sessionTarget,
          evaluatorId: evaluator.id,
        }),
      ).resolves.toMatchObject({
        action: "created",
        rule: {
          name: "All sessions",
          targetObject: EvalTargetObject.SESSION_TRANSCRIPT,
        },
      });
    });
  });

  describe("listMatchingSessions", () => {
    const HOUR_MS = 3_600_000;
    const DAY_MS = 24 * HOUR_MS;
    let sessionEvalsCaller: ReturnType<typeof callerFor>;

    beforeAll(() => {
      sessionEvalsCaller = callerFor(
        sessionWithProjectRole("ADMIN", {}, { sessionEvals: true }),
      );
    });

    it("selects a session only when one observation meets every condition", async () => {
      const now = Date.now();
      const observation = (
        sessionId: string,
        type: "GENERATION" | "SPAN",
        name: string,
        startMs: number,
      ) => {
        const id = randomUUID();
        return createEvent({
          id,
          span_id: id,
          trace_id: randomUUID(),
          project_id: projectId,
          session_id: sessionId,
          type,
          name,
          start_time: startMs * 1000,
          event_ts: startMs * 1000,
        });
      };
      const splitSession = randomUUID();
      const matchingSession = randomUUID();
      const matchStart = now - 2 * HOUR_MS;
      await createEventsCh([
        observation(splitSession, "GENERATION", "chat", now - HOUR_MS),
        observation(splitSession, "SPAN", "plan", now - HOUR_MS),
        observation(matchingSession, "SPAN", "setup", now - 3 * HOUR_MS),
        observation(matchingSession, "GENERATION", "plan", matchStart),
      ]);
      const filter: FilterState = [
        {
          column: "type",
          type: "stringOptions",
          operator: "any of",
          value: ["GENERATION"],
        },
        {
          column: "name",
          type: "stringOptions",
          operator: "any of",
          value: ["plan"],
        },
      ];

      await expect(
        sessionEvalsCaller.evalsV2.rules.listMatchingSessions({
          projectId,
          filter,
          fromTimestamp: new Date(now - DAY_MS),
          toTimestamp: new Date(now),
          limit: 10,
        }),
      ).resolves.toEqual([
        { sessionId: matchingSession, timestamp: new Date(matchStart) },
      ]);
    });

    it("rejects a window that is empty, reversed or longer than 30 days", async () => {
      const now = Date.now();
      const list = (fromMs: number) =>
        sessionEvalsCaller.evalsV2.rules.listMatchingSessions({
          projectId,
          filter: [
            {
              column: "name",
              type: "stringOptions",
              operator: "any of",
              value: [randomUUID()],
            },
          ],
          fromTimestamp: new Date(fromMs),
          toTimestamp: new Date(now),
          limit: 1,
        });

      for (const fromMs of [now, now + HOUR_MS, now - 30 * DAY_MS - 1]) {
        await expect(list(fromMs)).rejects.toMatchObject({
          code: "BAD_REQUEST",
        });
      }
      await expect(list(now - 30 * DAY_MS)).resolves.toEqual([]);
    });

    it("rejects a filter session rules do not support", async () => {
      const now = Date.now();

      await expect(
        sessionEvalsCaller.evalsV2.rules.listMatchingSessions({
          projectId,
          filter: [
            {
              column: "name",
              type: "stringOptions",
              operator: "none of",
              value: ["plan"],
            },
          ],
          fromTimestamp: new Date(now - HOUR_MS),
          toTimestamp: new Date(now),
          limit: 1,
        }),
      ).rejects.toMatchObject({
        code: "BAD_REQUEST",
        message: 'Filter operator "none of" is not supported on session rules.',
      });
    });

    it.each(["evaluationRule:read", "traces:read", "sessions:read"] as const)(
      "rejects a caller without %s",
      async (scope) => {
        const session = sessionWithProjectRole(
          "ADMIN",
          {},
          { sessionEvals: true },
        );
        const restricted = callerFor({
          ...session,
          policies: session.policies.map((policies) =>
            policies.map((policy) => ({
              ...policy,
              actions: policy.actions.filter((action) => action !== scope),
            })),
          ),
        });
        const now = Date.now();

        await expect(
          restricted.evalsV2.rules.listMatchingSessions({
            projectId,
            filter: [],
            fromTimestamp: new Date(now - HOUR_MS),
            toTimestamp: new Date(now),
            limit: 1,
          }),
        ).rejects.toMatchObject({ code: "FORBIDDEN" });
      },
    );
  });

  it("saves the project idle time on Cloud and self-hosted, only inside the idle bounds", async () => {
    const originalRegion = env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION;
    try {
      (env as any).NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = "DEV";
      await expect(
        caller.evalsV2.rules.saveTracingReadinessSettings({
          projectId,
          traceIdleMs: 30_000,
        }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await expect(
        caller.evalsV2.rules.saveTracingReadinessSettings({
          projectId,
          traceIdleMs: 3_600_001,
        }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(
        await prisma.tracingReadinessSettings.findUnique({
          where: { projectId },
        }),
      ).toBeNull();

      await expect(
        caller.evalsV2.rules.saveTracingReadinessSettings({
          projectId,
          traceIdleMs: 120_000,
        }),
      ).resolves.toEqual({ traceIdleMs: 120_000, sessionIdleMs: null });
      await expect(
        caller.evalsV2.rules.tracingReadinessSettings({ projectId }),
      ).resolves.toEqual({ traceIdleMs: 120_000, sessionIdleMs: null });
      const log = await prisma.auditLog.findFirst({
        where: {
          projectId,
          resourceType: "project",
          resourceId: projectId,
          action: "update",
        },
      });
      expect(log?.after).toContain("120000");

      (env as any).NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = undefined;
      await expect(
        caller.evalsV2.rules.saveTracingReadinessSettings({
          projectId,
          traceIdleMs: 300_000,
        }),
      ).resolves.toEqual({ traceIdleMs: 300_000, sessionIdleMs: null });
      await expect(
        caller.evalsV2.rules.tracingReadinessSettings({ projectId }),
      ).resolves.toEqual({ traceIdleMs: 300_000, sessionIdleMs: null });
    } finally {
      (env as any).NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = originalRegion;
      await prisma.tracingReadinessSettings.deleteMany({
        where: { projectId },
      });
      await prisma.auditLog.deleteMany({
        where: { projectId, resourceType: "project", resourceId: projectId },
      });
    }
  });

  it("rejects saving the session idle time without session evals access", async () => {
    await expect(
      caller.evalsV2.rules.saveSessionIdleTime({
        projectId,
        sessionIdleMs: 1_800_000,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("saves the session idle time inside its bounds and clears it without touching the trace idle time", async () => {
    const sessionEvalsCaller = callerFor(
      sessionWithProjectRole("ADMIN", {}, { sessionEvals: true }),
    );
    const cacheKey = `langfuse:tracing-readiness-settings:${projectId}`;
    const cachedSettings = async () =>
      JSON.parse((await redis?.get(cacheKey)) ?? "null");
    try {
      // No row exists yet, so this value can only come from the cache.
      await redis?.set(
        cacheKey,
        JSON.stringify({ traceIdleMs: 600_000 }),
        "EX",
        300,
      );
      await expect(
        caller.evalsV2.rules.tracingReadinessSettings({ projectId }),
      ).resolves.toEqual({ traceIdleMs: 600_000, sessionIdleMs: null });

      for (const sessionIdleMs of [59_999, 7_140_001]) {
        await expect(
          sessionEvalsCaller.evalsV2.rules.saveSessionIdleTime({
            projectId,
            sessionIdleMs,
          }),
        ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      }

      await expect(
        sessionEvalsCaller.evalsV2.rules.saveSessionIdleTime({
          projectId,
          sessionIdleMs: 7_140_000,
        }),
      ).resolves.toEqual({ traceIdleMs: null, sessionIdleMs: 7_140_000 });
      expect(await cachedSettings()).toEqual({
        traceIdleMs: null,
        sessionIdleMs: 7_140_000,
      });
      await expect(
        sessionEvalsCaller.evalsV2.rules.saveTracingReadinessSettings({
          projectId,
          traceIdleMs: 300_000,
        }),
      ).resolves.toEqual({ traceIdleMs: 300_000, sessionIdleMs: 7_140_000 });
      expect(await cachedSettings()).toEqual({
        traceIdleMs: 300_000,
        sessionIdleMs: 7_140_000,
      });
      await expect(
        caller.evalsV2.rules.tracingReadinessSettings({ projectId }),
      ).resolves.toEqual({ traceIdleMs: 300_000, sessionIdleMs: 7_140_000 });

      await expect(
        sessionEvalsCaller.evalsV2.rules.saveSessionIdleTime({
          projectId,
          sessionIdleMs: null,
        }),
      ).resolves.toEqual({ traceIdleMs: 300_000, sessionIdleMs: null });
      await expect(
        sessionEvalsCaller.evalsV2.rules.saveTracingReadinessSettings({
          projectId,
          traceIdleMs: null,
        }),
      ).resolves.toEqual({ traceIdleMs: null, sessionIdleMs: null });
      expect(await cachedSettings()).toEqual({
        traceIdleMs: null,
        sessionIdleMs: null,
      });
    } finally {
      await redis?.del(cacheKey);
      await prisma.tracingReadinessSettings.deleteMany({
        where: { projectId },
      });
      await prisma.auditLog.deleteMany({
        where: { projectId, resourceType: "project", resourceId: projectId },
      });
    }
  });

  it("reads cached settings that carry a field from a newer release", async () => {
    const cacheKey = `langfuse:tracing-readiness-settings:${projectId}`;
    try {
      await redis?.set(
        cacheKey,
        JSON.stringify({
          traceIdleMs: 600_000,
          sessionIdleMs: 2_700_000,
          futureIdleMs: 900_000,
        }),
        "EX",
        300,
      );
      await expect(
        caller.evalsV2.rules.tracingReadinessSettings({ projectId }),
      ).resolves.toEqual({ traceIdleMs: 600_000, sessionIdleMs: 2_700_000 });
    } finally {
      await redis?.del(cacheKey);
    }
  });

  it("rejects reads and writes for another project", async () => {
    await expect(
      caller.evalsV2.rules.list({ projectId: otherProjectId }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(
      caller.evalsV2.rules.listForExperimentDataset({
        projectId: otherProjectId,
        datasetId: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(
      caller.evalsV2.rules.create({
        ...ruleInput(),
        projectId: otherProjectId,
      }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });

    // Session evals are enabled for the caller's own project, so only the project binding can reject these.
    const sessionEvalsCaller = callerFor(
      sessionWithProjectRole("ADMIN", {}, { sessionEvals: true }),
    );
    const foreignSessionTarget = {
      projectId: otherProjectId,
      filter: [],
      sampling: 1,
      targetObject: EvalTargetObject.SESSION_TRANSCRIPT,
    };
    await expect(
      sessionEvalsCaller.evalsV2.rules.createSessionTranscriptRule({
        ...ruleInput(),
        projectId: otherProjectId,
        targetObject: EvalTargetObject.SESSION_TRANSCRIPT,
      }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(
      sessionEvalsCaller.evalsV2.rules.saveSessionIdleTime({
        projectId: otherProjectId,
        sessionIdleMs: 1_800_000,
      }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(
      sessionEvalsCaller.evalsV2.rules.suggestName(foreignSessionTarget),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(
      sessionEvalsCaller.evalsV2.rules.createOrAttachFromEvaluatorFilters({
        ...foreignSessionTarget,
        evaluatorId: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    const now = Date.now();
    await expect(
      sessionEvalsCaller.evalsV2.rules.listMatchingSessions({
        projectId: otherProjectId,
        filter: [],
        fromTimestamp: new Date(now - 3_600_000),
        toTimestamp: new Date(now),
        limit: 1,
      }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("rejects creating or enabling trace rules in legacy write mode", async () => {
    const originalRegion = env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION;
    const originalWriteMode = env.LANGFUSE_MIGRATION_V4_WRITE_MODE;
    (env as any).NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = "DEV";
    try {
      const evaluator = await createEvaluator("Trace transcript evaluator");
      const traceRuleInput = {
        ...ruleInput(),
        targetObject: EvalTargetObject.TRACE_TRANSCRIPT,
        evaluatorAssignments: [
          {
            evaluatorId: evaluator.id,
            variableMapping: [
              {
                templateVariable: "output",
                selectedColumnId: "threads",
                jsonSelector: null,
              },
            ],
          },
        ],
      };
      const leftoverRule = await caller.evalsV2.rules.createTraceTranscriptRule(
        { ...traceRuleInput, enabled: false },
      );

      (env as any).LANGFUSE_MIGRATION_V4_WRITE_MODE = "legacy";
      const legacyCaller = callerFor(
        sessionWithProjectRole("ADMIN", { v4WriteMode: "legacy" }),
      );

      await expect(
        legacyCaller.evalsV2.rules.createTraceTranscriptRule(traceRuleInput),
      ).rejects.toMatchObject({
        code: "FORBIDDEN",
        message: expect.stringContaining(
          "LANGFUSE_MIGRATION_V4_WRITE_MODE=legacy",
        ),
      });
      await expect(
        legacyCaller.evalsV2.rules.setEnabled({
          projectId,
          ruleId: leftoverRule.id,
          enabled: true,
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(
        prisma.evaluationRule.findMany({
          where: { projectId },
          select: { id: true, status: true },
        }),
      ).resolves.toEqual([
        { id: leftoverRule.id, status: JobConfigState.INACTIVE },
      ]);
    } finally {
      (env as any).NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = originalRegion;
      (env as any).LANGFUSE_MIGRATION_V4_WRITE_MODE = originalWriteMode;
    }
  });
});

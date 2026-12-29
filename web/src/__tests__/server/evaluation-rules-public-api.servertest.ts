import { randomUUID } from "node:crypto";
import type { NextApiRequest, NextApiResponse } from "next";
import { createMocks } from "node-mocks-http";
import { EvalTargetObject, EvalTemplateType } from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import { env as sharedEnv } from "@langfuse/shared/src/env";
import { createOrgProjectAndApiKey, logger } from "@langfuse/shared/src/server";
import {
  makeAPICall,
  makeZodVerifiedAPICall,
} from "@/src/__tests__/test-utils";
import {
  createCodeEvaluator,
  createEvaluationRule,
} from "@/src/__tests__/server/stable-evaluation-public-api-test-utils";
import { env } from "@/src/env.mjs";
import { EvaluatorService } from "@/src/features/evals/v2/server/evaluators/evaluatorService";
import { RuleService } from "@/src/features/evals/v2/server/rules/ruleService";
import { evaluationRuleApiHandler } from "@/src/features/public-api/server/evaluation/evaluationRuleApiHandler";
import { evaluationRulesApiHandler } from "@/src/features/public-api/server/evaluation/evaluationRulesApiHandler";
import {
  DeleteEvaluationRuleResponse,
  EvaluationRule,
  ListEvaluationRulesResponse,
} from "@/src/features/public-api/types/evaluation/evaluationRules";
import { Evaluator } from "@/src/features/public-api/types/evaluation/evaluators";
import { PublicApiError } from "./public-api-errors";

const createLegacyRule = (projectId: string, name: string) =>
  prisma.evaluationRule.create({
    data: {
      projectId,
      name,
      targetObject: EvalTargetObject.TRACE,
      status: "INACTIVE",
      filter: [
        {
          type: "string",
          column: "Trace Name",
          key: "legacy-filter-key",
          operator: "=",
          value: "legacy trace",
        },
      ],
      sampling: 1,
      delay: 0,
      timeScope: ["NEW"],
    },
  });

const createSessionRule = (projectId: string) =>
  prisma.evaluationRule.create({
    data: {
      projectId,
      name: "session rule",
      targetObject: EvalTargetObject.SESSION_TRANSCRIPT,
      status: "INACTIVE",
      filter: [],
      sampling: 1,
      delay: 0,
      timeScope: ["NEW"],
    },
  });

const createTraceRule = (projectId: string, evaluatorId: string) =>
  new RuleService(prisma, async () => undefined, {
    includeTraceTranscriptRules: true,
  }).createTranscriptRule(
    {
      projectId,
      name: "trace rule",
      targetObject: EvalTargetObject.TRACE_TRANSCRIPT,
      filter: [],
      sampling: 1,
      enabled: false,
      evaluatorAssignments: [{ evaluatorId, variableMapping: null }],
    },
    null,
  );

describe("stable evaluation rules public API", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("creates evaluation rules", async () => {
    const { auth } = await createOrgProjectAndApiKey();
    const evaluator = await createCodeEvaluator("rule evaluator", auth);
    const datasetId = randomUUID();
    const body = {
      name: "same rule name",
      enabled: false,
      filter: [
        {
          type: "boolean" as const,
          column: "isExperimentItemRootSpan" as const,
          operator: "=" as const,
          value: true,
        },
        {
          type: "stringOptions" as const,
          column: "datasetId" as const,
          operator: "any of" as const,
          value: [datasetId],
        },
        {
          type: "null" as const,
          column: "parentObservationId" as const,
          operator: "is null" as const,
          value: "" as const,
        },
      ],
      evaluatorAssignments: [
        { evaluatorId: evaluator.body.id, variableMapping: null },
      ],
    };

    const first = await makeZodVerifiedAPICall(
      EvaluationRule,
      "POST",
      "/api/public/v2/evaluation-rules",
      body,
      auth,
      201,
    );
    const second = await makeZodVerifiedAPICall(
      EvaluationRule,
      "POST",
      "/api/public/v2/evaluation-rules",
      body,
      auth,
      201,
    );
    expect(first.body.id).not.toBe(second.body.id);
    expect(first.body).toMatchObject({
      target: "observation",
      createdBy: null,
      sampling: 1,
      evaluatorAssignments: [
        {
          evaluatorId: evaluator.body.id,
          variableMapping: null,
        },
      ],
    });
    expect(first.body.filter).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          column: "isExperimentItemRootSpan",
          value: true,
        }),
        expect.objectContaining({
          column: "datasetId",
          value: [datasetId],
        }),
        expect.objectContaining({
          type: "null",
          column: "parentObservationId",
          operator: "is null",
          value: "",
        }),
      ]),
    );

    const nullSampling = await makeAPICall(
      "POST",
      "/api/public/v2/evaluation-rules",
      {
        ...body,
        name: "invalid nullable sampling",
        sampling: null,
      },
      auth,
    );
    expect(nullSampling.status).toBe(400);

    const enabledWithoutEvaluator = await makeAPICall(
      "POST",
      "/api/public/v2/evaluation-rules",
      {
        name: "invalid active draft",
        enabled: true,
        sampling: 1,
        filter: [],
        evaluatorAssignments: [],
      },
      auth,
    );
    expect(enabledWithoutEvaluator.status).toBe(400);
  });

  it("gets an evaluation rule", async () => {
    const { auth, projectId } = await createOrgProjectAndApiKey();
    const user = await prisma.user.create({
      data: {
        id: randomUUID(),
        name: "Rule Author",
        email: `${randomUUID()}@example.com`,
      },
    });
    const evaluator = await new EvaluatorService(
      prisma,
      async () => undefined,
    ).create(
      {
        projectId,
        name: "rule author evaluator",
        description: null,
        definition: {
          type: EvalTemplateType.CODE,
          sourceCode: "function evaluate() { return { scores: [] }; }",
          sourceCodeLanguage: "TYPESCRIPT",
        },
      },
      user.id,
    );
    const rule = await new RuleService(prisma, async () => undefined).create(
      {
        projectId,
        name: "authored rule",
        targetObject: EvalTargetObject.EVENT,
        enabled: false,
        sampling: 1,
        filter: [],
        evaluatorAssignments: [
          { evaluatorId: evaluator.id, variableMapping: null },
        ],
      },
      user.id,
    );

    const response = await makeZodVerifiedAPICall(
      EvaluationRule,
      "GET",
      `/api/public/v2/evaluation-rules/${rule.id}`,
      undefined,
      auth,
    );
    expect(response.body.createdBy).toEqual({
      id: user.id,
      name: user.name,
    });

    const legacy = await createLegacyRule(projectId, "legacy get rule");
    await prisma.evaluationRule.update({
      where: { id: legacy.id },
      data: {
        filter: [
          {
            type: "string",
            column: "Trace Name",
            operator: "=",
            value: "legacy trace",
          },
          {
            type: "booleanObject",
            column: "metadata",
            key: "reviewed",
            operator: "=",
            value: true,
          },
          {
            type: "positionInTrace",
            column: "positionInTrace",
            operator: "=",
            key: "root",
          },
        ],
      },
    });
    await prisma.evaluationRuleEvaluatorAssignment.create({
      data: {
        projectId,
        evaluationRuleId: legacy.id,
        evaluatorId: evaluator.id,
        variableMapping: [
          {
            templateVariable: "input",
            langfuseObject: "trace",
            objectName: null,
            selectedColumnId: "input",
            jsonSelector: null,
          },
          {
            templateVariable: "output",
            langfuseObject: "generation",
            objectName: "answer-generation",
            selectedColumnId: "output",
            jsonSelector: "$.answer",
          },
        ],
      },
    });
    const legacyResponse = await makeZodVerifiedAPICall(
      EvaluationRule,
      "GET",
      `/api/public/v2/evaluation-rules/${legacy.id}`,
      undefined,
      auth,
    );
    expect(legacyResponse.body).toMatchObject({
      id: legacy.id,
      filter: [
        { column: "Trace Name", value: "legacy trace" },
        {
          type: "booleanObject",
          column: "metadata",
          key: "reviewed",
          value: true,
        },
        {
          type: "positionInTrace",
          column: "positionInTrace",
          key: "root",
        },
      ],
      evaluatorAssignments: [
        {
          variableMapping: [
            {
              mappingType: "legacy",
              variable: "input",
              langfuseObject: "trace",
              objectName: null,
              source: "input",
            },
            {
              mappingType: "legacy",
              variable: "output",
              langfuseObject: "generation",
              objectName: "answer-generation",
              source: "output",
              jsonPath: "$.answer",
            },
          ],
        },
      ],
    });
  });

  it("returns 404 when getting an invalid evaluation rule ID", async () => {
    const { auth } = await createOrgProjectAndApiKey();
    const missing = await makeAPICall(
      "GET",
      `/api/public/v2/evaluation-rules/${randomUUID()}`,
      undefined,
      auth,
    );
    expect(missing.status).toBe(404);
  });

  it("rejects an LLM evaluator assignment when no variable mapping is configured", async () => {
    const { auth } = await createOrgProjectAndApiKey();
    const evaluator = await makeZodVerifiedAPICall(
      Evaluator,
      "POST",
      "/api/public/v2/evaluators",
      {
        name: "LLM evaluator without default mapping",
        type: "llm_as_judge",
        prompt: [{ role: "user", content: "Judge {{input}}" }],
        outputDefinition: {
          dataType: "NUMERIC",
          minValue: 0,
          maxValue: 1,
        },
      },
      auth,
      201,
    );

    const rule = await makeAPICall(
      "POST",
      "/api/public/v2/evaluation-rules",
      {
        name: "Rule without variable mapping",
        enabled: false,
        evaluatorAssignments: [{ evaluatorId: evaluator.body.id }],
      },
      auth,
    );

    expect(rule.status).toBe(400);
    expect(PublicApiError.parse(rule.body)).toMatchObject({
      code: "invalid_request",
      message:
        'Evaluator "LLM evaluator without default mapping": Missing mappings for evaluator variables: input',
    });
  });

  it("lists evaluation rules", async () => {
    const { auth, projectId } = await createOrgProjectAndApiKey();
    const evaluator = await createCodeEvaluator("listed rule evaluator", auth);
    const modern = await createEvaluationRule({
      name: "listed modern rule",
      evaluatorId: evaluator.body.id,
      auth,
    });
    const legacy = await createLegacyRule(projectId, "legacy listed rule");

    const response = await makeZodVerifiedAPICall(
      ListEvaluationRulesResponse,
      "GET",
      "/api/public/v2/evaluation-rules",
      undefined,
      auth,
    );
    expect(response.body.data).toContainEqual(
      expect.objectContaining({ id: modern.body.id }),
    );
    expect(response.body.data.find(({ id }) => id === legacy.id)).toMatchObject(
      {
        id: legacy.id,
        filter: [
          {
            type: "string",
            column: "Trace Name",
            key: "legacy-filter-key",
            operator: "=",
            value: "legacy trace",
          },
        ],
      },
    );
  });

  it("lists evaluation rules with cursor pagination", async () => {
    const { auth } = await createOrgProjectAndApiKey();
    const evaluator = await createCodeEvaluator(
      "paginated rule evaluator",
      auth,
    );
    const created = await Promise.all([
      createEvaluationRule({
        name: "paginated rule one",
        evaluatorId: evaluator.body.id,
        auth,
      }),
      createEvaluationRule({
        name: "paginated rule two",
        evaluatorId: evaluator.body.id,
        auth,
      }),
    ]);

    const firstPage = await makeZodVerifiedAPICall(
      ListEvaluationRulesResponse,
      "GET",
      "/api/public/v2/evaluation-rules?limit=1",
      undefined,
      auth,
    );
    expect(firstPage.body.data).toHaveLength(1);
    expect(firstPage.body.meta.cursor).toEqual(expect.any(String));

    const secondPage = await makeZodVerifiedAPICall(
      ListEvaluationRulesResponse,
      "GET",
      `/api/public/v2/evaluation-rules?limit=1&cursor=${encodeURIComponent(firstPage.body.meta.cursor!)}`,
      undefined,
      auth,
    );
    expect(secondPage.body.data).toHaveLength(1);
    expect(secondPage.body.meta.cursor).toBeUndefined();
    expect(
      new Set(
        [...firstPage.body.data, ...secondPage.body.data].map(({ id }) => id),
      ),
    ).toEqual(new Set(created.map(({ body: { id } }) => id)));
  });

  it("reads trace rules and lists rules by target", async () => {
    const { auth, projectId } = await createOrgProjectAndApiKey();
    const evaluator = await createCodeEvaluator("trace rule evaluator", auth);
    const traceRule = await createTraceRule(projectId, evaluator.body.id);
    const observationRule = await createEvaluationRule({
      name: "observation rule",
      evaluatorId: evaluator.body.id,
      auth,
    });
    const legacy = await createLegacyRule(projectId, "legacy rule");

    const response = await makeZodVerifiedAPICall(
      EvaluationRule,
      "GET",
      `/api/public/v2/evaluation-rules/${traceRule.id}`,
      undefined,
      auth,
    );
    expect(response.body).toMatchObject({ id: traceRule.id, target: "trace" });

    const listedIds = async (target: string) =>
      (
        await makeZodVerifiedAPICall(
          ListEvaluationRulesResponse,
          "GET",
          `/api/public/v2/evaluation-rules?target=${target}`,
          undefined,
          auth,
        )
      ).body.data.map(({ id }) => id);
    await expect(listedIds("trace")).resolves.toEqual([traceRule.id]);
    await expect(listedIds("observation")).resolves.toEqual([
      observationRule.body.id,
    ]);
    await expect(listedIds("legacy_trace")).resolves.toEqual([legacy.id]);

    const internalTarget = await makeAPICall(
      "GET",
      "/api/public/v2/evaluation-rules?target=trace_transcript",
      undefined,
      auth,
    );
    expect(internalTarget.status).toBe(400);
  });

  it("skips unknown stored targets in lists and omits them on reads", async () => {
    const { auth, projectId } = await createOrgProjectAndApiKey();
    const evaluator = await createCodeEvaluator("known target evaluator", auth);
    const known = await createEvaluationRule({
      name: "known target",
      evaluatorId: evaluator.body.id,
      auth,
    });
    const unknown = await prisma.evaluationRule.create({
      data: {
        projectId,
        name: "future target",
        targetObject: "future_target",
        status: "INACTIVE",
        filter: [],
        sampling: 1,
        delay: 0,
        timeScope: ["NEW"],
      },
    });
    const warn = vi.spyOn(logger, "warn");

    const list = createMocks<NextApiRequest, NextApiResponse>({
      method: "GET",
      url: "/api/public/v2/evaluation-rules",
      headers: { authorization: auth },
    });
    await evaluationRulesApiHandler(list.req, list.res);
    expect(list.res._getStatusCode()).toBe(200);
    expect(
      ListEvaluationRulesResponse.parse(list.res._getJSONData()).data.map(
        ({ id }) => id,
      ),
    ).toEqual([known.body.id]);
    expect(warn).toHaveBeenCalledWith("Unknown evaluation rule target object", {
      projectId,
      ruleId: unknown.id,
      targetObject: "future_target",
    });

    const read = createMocks<NextApiRequest, NextApiResponse>({
      method: "GET",
      url: `/api/public/v2/evaluation-rules/${unknown.id}`,
      query: { evaluationRuleId: unknown.id },
      headers: { authorization: auth },
    });
    await evaluationRuleApiHandler(read.req, read.res);
    expect(read.res._getStatusCode()).toBe(200);
    const readBody = EvaluationRule.parse(read.res._getJSONData());
    expect(readBody.id).toBe(unknown.id);
    expect(readBody.target).toBeUndefined();
  });

  describe("session rules", () => {
    const originalCloudRegion = sharedEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION;
    const originalEnabledProjectIds =
      sharedEnv.LANGFUSE_SESSION_EVALS_ENABLED_PROJECT_IDS;

    const setSessionEvals = (gate: {
      cloudRegion: string | undefined;
      enabledProjectIds: string[];
    }) => {
      (sharedEnv as any).NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = gate.cloudRegion;
      (sharedEnv as any).LANGFUSE_SESSION_EVALS_ENABLED_PROJECT_IDS =
        gate.enabledProjectIds;
    };

    afterEach(() => {
      setSessionEvals({
        cloudRegion: originalCloudRegion,
        enabledProjectIds: originalEnabledProjectIds,
      });
    });

    const callRules = async (
      auth: string,
      method: "GET" | "POST",
      options: { query?: { target?: string }; body?: object } = {},
    ) => {
      const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
        method,
        url: "/api/public/v2/evaluation-rules",
        headers: { authorization: auth, "content-type": "application/json" },
        ...options,
      });
      await evaluationRulesApiHandler(req, res);
      return res;
    };

    const callRule = async (
      auth: string,
      method: "GET" | "PATCH" | "DELETE",
      evaluationRuleId: string,
      body?: object,
    ) => {
      const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
        method,
        url: `/api/public/v2/evaluation-rules/${evaluationRuleId}`,
        query: { evaluationRuleId },
        headers: { authorization: auth, "content-type": "application/json" },
        body,
      });
      await evaluationRuleApiHandler(req, res);
      return res;
    };

    it("creates session rules on enabled projects", async () => {
      const { auth, projectId } = await createOrgProjectAndApiKey();
      setSessionEvals({ cloudRegion: "DEV", enabledProjectIds: [projectId] });
      const evaluator = await makeZodVerifiedAPICall(
        Evaluator,
        "POST",
        "/api/public/v2/evaluators",
        {
          name: "session judge",
          type: "llm_as_judge",
          prompt: "Judge {{conversation}}",
          variableMapping: [{ variable: "conversation", source: "input" }],
          outputDefinition: { dataType: "BOOLEAN" },
        },
        auth,
        201,
      );
      const body = {
        name: "session rule",
        target: "session",
        enabled: true,
        sampling: 0.5,
        filter: [
          {
            type: "stringOptions",
            column: "traceName",
            operator: "any of",
            value: ["support-agent"],
          },
        ],
        evaluatorAssignments: [
          {
            evaluatorId: evaluator.body.id,
            variableMapping: [{ variable: "conversation", source: "threads" }],
          },
        ],
      };

      const created = await callRules(auth, "POST", { body });
      expect(created._getStatusCode()).toBe(201);
      const rule = EvaluationRule.parse(created._getJSONData());
      expect(rule).toMatchObject(body);
      await expect(
        prisma.evaluationRule.findUnique({
          where: { id: rule.id },
          select: { targetObject: true, delay: true, idleTime: true },
        }),
      ).resolves.toEqual({
        targetObject: EvalTargetObject.SESSION_TRANSCRIPT,
        delay: 0,
        idleTime: null,
      });

      for (const filter of [
        {
          type: "string",
          column: "sessionId",
          operator: "=",
          value: "session-1",
        },
        {
          type: "stringOptions",
          column: "datasetId",
          operator: "any of",
          value: ["dataset-1"],
        },
      ]) {
        const rejected = await callRules(auth, "POST", {
          body: { ...body, filter: [filter] },
        });
        expect(rejected._getStatusCode()).toBe(400);
        expect(PublicApiError.parse(rejected._getJSONData()).message).toBe(
          `Filter column "${filter.column}" is not supported on session rules.`,
        );
      }
    });

    it("manages but does not create session rules when self-hosted", async () => {
      const { auth, projectId } = await createOrgProjectAndApiKey();
      setSessionEvals({
        cloudRegion: undefined,
        enabledProjectIds: [projectId],
      });
      const { id } = await createSessionRule(projectId);

      const created = await callRules(auth, "POST", {
        body: {
          name: "session rule",
          target: "session",
          enabled: false,
          evaluatorAssignments: [],
        },
      });
      expect(created._getStatusCode()).toBe(403);
      expect(PublicApiError.parse(created._getJSONData()).message).toBe(
        "Session evaluations are not available for this project.",
      );

      const read = await callRule(auth, "GET", id);
      expect(EvaluationRule.parse(read._getJSONData())).toMatchObject({
        id,
        target: "session",
      });
      for (const query of [{}, { target: "session" }]) {
        const listed = await callRules(auth, "GET", { query });
        expect(
          ListEvaluationRulesResponse.parse(listed._getJSONData()).data,
        ).toEqual([expect.objectContaining({ id, target: "session" })]);
      }

      const datasetFilter = await callRule(auth, "PATCH", id, {
        filter: [
          {
            type: "stringOptions",
            column: "datasetId",
            operator: "any of",
            value: ["1"],
          },
        ],
      });
      expect(datasetFilter._getStatusCode()).toBe(400);
      expect(PublicApiError.parse(datasetFilter._getJSONData()).message).toBe(
        'Filter column "datasetId" is not supported on session rules.',
      );
      const patched = await callRule(auth, "PATCH", id, { sampling: 0.5 });
      expect(EvaluationRule.parse(patched._getJSONData())).toMatchObject({
        id,
        target: "session",
        sampling: 0.5,
      });
      await expect(
        prisma.evaluationRule.findUniqueOrThrow({ where: { id } }),
      ).resolves.toMatchObject({
        targetObject: EvalTargetObject.SESSION_TRANSCRIPT,
      });

      const deleted = await callRule(auth, "DELETE", id);
      expect(deleted._getStatusCode()).toBe(200);
      await expect(
        prisma.evaluationRule.count({ where: { projectId } }),
      ).resolves.toBe(0);
    });
  });

  it("creates trace rules", async () => {
    const { auth } = await createOrgProjectAndApiKey();
    const evaluator = await makeZodVerifiedAPICall(
      Evaluator,
      "POST",
      "/api/public/v2/evaluators",
      {
        name: "trace judge",
        type: "llm_as_judge",
        prompt: "Judge {{conversation}}",
        variableMapping: [{ variable: "conversation", source: "input" }],
        outputDefinition: { dataType: "BOOLEAN" },
      },
      auth,
      201,
    );
    const threadsMapping = [
      {
        variable: "conversation",
        source: "threads",
        jsonPath: "$[0].messages",
      },
    ];
    const traceFilters = [
      {
        type: "stringOptions",
        column: "traceName",
        operator: "any of",
        value: ["support-agent"],
      },
      {
        type: "arrayOptions",
        column: "tags",
        operator: "all of",
        value: ["production"],
      },
      {
        type: "boolean",
        column: "isRootObservation",
        operator: "=",
        value: true,
      },
    ];
    const body = {
      name: "trace rule",
      target: "trace",
      enabled: true,
      sampling: 0.5,
      filter: traceFilters,
      evaluatorAssignments: [
        { evaluatorId: evaluator.body.id, variableMapping: threadsMapping },
      ],
    };

    const created = await makeZodVerifiedAPICall(
      EvaluationRule,
      "POST",
      "/api/public/v2/evaluation-rules",
      body,
      auth,
      201,
    );
    expect(created.body).toMatchObject({
      target: "trace",
      enabled: true,
      sampling: 0.5,
      filter: traceFilters,
      evaluatorAssignments: [
        { evaluatorId: evaluator.body.id, variableMapping: threadsMapping },
      ],
    });
    await expect(
      prisma.evaluationRule.findUnique({
        where: { id: created.body.id },
        select: { targetObject: true, delay: true },
      }),
    ).resolves.toEqual({
      targetObject: EvalTargetObject.TRACE_TRANSCRIPT,
      delay: 0,
    });

    const inheritedObservationMapping = await makeAPICall(
      "POST",
      "/api/public/v2/evaluation-rules",
      {
        ...body,
        evaluatorAssignments: [{ evaluatorId: evaluator.body.id }],
      },
      auth,
    );
    expect(inheritedObservationMapping.status).toBe(400);
    expect(PublicApiError.parse(inheritedObservationMapping.body).message).toBe(
      `Evaluator "trace judge" can't run on trace rules: map "conversation" to threads in this rule's variable mapping.`,
    );

    const observationOnlyFilter = await makeAPICall(
      "POST",
      "/api/public/v2/evaluation-rules",
      {
        ...body,
        filter: [
          {
            type: "number",
            column: "toolCalls",
            operator: ">",
            value: 0,
          },
        ],
      },
      auth,
    );
    expect(observationOnlyFilter.status).toBe(400);
    expect(PublicApiError.parse(observationOnlyFilter.body).message).toBe(
      'Filter column "toolCalls" is not supported on trace rules.',
    );

    for (const target of [
      "trace_transcript",
      "session_transcript",
      "legacy_trace",
      "experiment",
    ]) {
      const invalidTarget = await makeAPICall(
        "POST",
        "/api/public/v2/evaluation-rules",
        { ...body, target },
        auth,
      );
      expect(invalidTarget.status).toBe(400);
      expect(
        PublicApiError.parse(invalidTarget.body).details?.issues,
      ).toContainEqual(
        expect.objectContaining({ code: "invalid_value", path: ["target"] }),
      );
    }
  });

  it("rejects experiment filters when creating trace rules", async () => {
    const { auth } = await createOrgProjectAndApiKey();
    const experimentFilters = [
      {
        type: "stringOptions",
        column: "experimentId",
        operator: "any of",
        value: ["experiment-1"],
      },
      {
        type: "string",
        column: "experimentName",
        operator: "starts with",
        value: "nightly",
      },
      {
        type: "stringOptions",
        column: "datasetId",
        operator: "any of",
        value: [randomUUID()],
      },
      {
        type: "boolean",
        column: "isExperimentItemRootSpan",
        operator: "=",
        value: true,
      },
    ];

    for (const filter of experimentFilters) {
      const created = await makeAPICall(
        "POST",
        "/api/public/v2/evaluation-rules",
        {
          name: "trace rule",
          target: "trace",
          enabled: false,
          filter: [filter],
          evaluatorAssignments: [],
        },
        auth,
      );
      expect(created.status).toBe(400);
      expect(PublicApiError.parse(created.body).message).toBe(
        `Filter column "${filter.column}" is not supported on trace rules.`,
      );
    }
  });

  it("rejects creating trace rules in legacy write mode", async () => {
    const { auth, projectId } = await createOrgProjectAndApiKey();
    const create = async (target: "observation" | "trace") => {
      const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
        method: "POST",
        url: "/api/public/v2/evaluation-rules",
        headers: { authorization: auth, "content-type": "application/json" },
        body: {
          name: `${target} rule`,
          target,
          enabled: false,
          evaluatorAssignments: [],
        },
      });
      await evaluationRulesApiHandler(req, res);
      return res;
    };

    const originalWriteMode = env.LANGFUSE_MIGRATION_V4_WRITE_MODE;
    (env as any).LANGFUSE_MIGRATION_V4_WRITE_MODE = "legacy";
    try {
      const trace = await create("trace");
      expect(trace._getStatusCode()).toBe(403);
      expect(PublicApiError.parse(trace._getJSONData()).message).toContain(
        "LANGFUSE_MIGRATION_V4_WRITE_MODE=legacy",
      );
      expect((await create("observation"))._getStatusCode()).toBe(201);
    } finally {
      (env as any).LANGFUSE_MIGRATION_V4_WRITE_MODE = originalWriteMode;
    }

    await expect(
      prisma.evaluationRule.findMany({
        where: { projectId },
        select: { targetObject: true },
      }),
    ).resolves.toEqual([{ targetObject: EvalTargetObject.EVENT }]);
  });

  it("patches and deletes trace rules", async () => {
    const { auth, projectId } = await createOrgProjectAndApiKey();
    const evaluator = await makeZodVerifiedAPICall(
      Evaluator,
      "POST",
      "/api/public/v2/evaluators",
      {
        name: "trace judge",
        type: "llm_as_judge",
        prompt: "Judge {{conversation}}",
        variableMapping: [{ variable: "conversation", source: "input" }],
        outputDefinition: { dataType: "BOOLEAN" },
      },
      auth,
      201,
    );
    const codeEvaluator = await createCodeEvaluator("trace code", auth);
    const traceRule = await createTraceRule(projectId, codeEvaluator.body.id);
    const threadsMapping = [
      {
        variable: "conversation",
        source: "threads",
        jsonPath: "$[-1:].messages",
      },
    ];

    const patched = await makeZodVerifiedAPICall(
      EvaluationRule,
      "PATCH",
      `/api/public/v2/evaluation-rules/${traceRule.id}`,
      {
        enabled: true,
        filter: [
          {
            type: "stringOptions",
            column: "traceName",
            operator: "any of",
            value: ["checkout"],
          },
        ],
        evaluatorAssignments: [
          { evaluatorId: evaluator.body.id, variableMapping: threadsMapping },
        ],
      },
      auth,
    );
    expect(patched.body).toMatchObject({
      target: "trace",
      enabled: true,
      filter: [{ column: "traceName", value: ["checkout"] }],
      evaluatorAssignments: [
        { evaluatorId: evaluator.body.id, variableMapping: threadsMapping },
      ],
    });

    const resampled = await makeZodVerifiedAPICall(
      EvaluationRule,
      "PATCH",
      `/api/public/v2/evaluation-rules/${traceRule.id}`,
      { sampling: 0.5 },
      auth,
    );
    expect(resampled.body).toMatchObject({
      sampling: 0.5,
      filter: [{ column: "traceName", value: ["checkout"] }],
    });

    for (const filter of [
      {
        type: "null",
        column: "parentObservationId",
        operator: "is null",
        value: "",
      },
      {
        type: "stringOptions",
        column: "experimentId",
        operator: "any of",
        value: ["experiment-1"],
      },
      {
        type: "string",
        column: "experimentName",
        operator: "=",
        value: "nightly",
      },
      {
        type: "stringOptions",
        column: "datasetId",
        operator: "any of",
        value: [randomUUID()],
      },
      {
        type: "boolean",
        column: "isExperimentItemRootSpan",
        operator: "=",
        value: true,
      },
    ]) {
      const unsupportedFilter = await makeAPICall(
        "PATCH",
        `/api/public/v2/evaluation-rules/${traceRule.id}`,
        { filter: [filter] },
        auth,
      );
      expect(unsupportedFilter.status).toBe(400);
      expect(PublicApiError.parse(unsupportedFilter.body).message).toBe(
        `Filter column "${filter.column}" is not supported on trace rules.`,
      );
    }

    await makeZodVerifiedAPICall(
      DeleteEvaluationRuleResponse,
      "DELETE",
      `/api/public/v2/evaluation-rules/${traceRule.id}`,
      undefined,
      auth,
    );
    await expect(
      prisma.evaluationRule.findUnique({ where: { id: traceRule.id } }),
    ).resolves.toBeNull();
  });

  it("hides trace rules and evaluators from other projects", async () => {
    const { auth, projectId } = await createOrgProjectAndApiKey();
    const { auth: otherProjectAuth, projectId: otherProjectId } =
      await createOrgProjectAndApiKey();
    const evaluator = await createCodeEvaluator("cross-project trace", auth);
    const traceRule = await createTraceRule(projectId, evaluator.body.id);

    for (const [method, body] of [
      ["GET", undefined],
      ["PATCH", { name: "cross-project rename", enabled: true }],
      ["PATCH", { filter: [] }],
      ["DELETE", undefined],
    ] as const) {
      const response = await makeAPICall(
        method,
        `/api/public/v2/evaluation-rules/${traceRule.id}`,
        body,
        otherProjectAuth,
      );
      expect(response.status).toBe(404);
      expect(PublicApiError.parse(response.body)).toMatchObject({
        code: "resource_not_found",
        message: "Evaluation rule not found",
      });
    }
    await expect(
      prisma.evaluationRule.findUniqueOrThrow({
        where: { id: traceRule.id },
        select: { projectId: true, name: true, status: true },
      }),
    ).resolves.toEqual({ projectId, name: "trace rule", status: "INACTIVE" });

    const crossProjectEvaluator = await makeAPICall(
      "POST",
      "/api/public/v2/evaluation-rules",
      {
        name: "cross-project evaluator rule",
        target: "trace",
        enabled: false,
        filter: [],
        evaluatorAssignments: [
          { evaluatorId: evaluator.body.id, variableMapping: null },
        ],
      },
      otherProjectAuth,
    );
    expect(crossProjectEvaluator.status).toBe(404);
    expect(PublicApiError.parse(crossProjectEvaluator.body)).toMatchObject({
      code: "resource_not_found",
      message: "Evaluator not found",
    });
    await expect(
      prisma.evaluationRule.count({ where: { projectId: otherProjectId } }),
    ).resolves.toBe(0);
  });

  it("patches an evaluation rule", async () => {
    const { auth, projectId } = await createOrgProjectAndApiKey();
    const evaluator = await createCodeEvaluator("patched rule evaluator", auth);
    const rule = await createEvaluationRule({
      name: "rule before patch",
      evaluatorId: evaluator.body.id,
      auth,
    });

    const response = await makeZodVerifiedAPICall(
      EvaluationRule,
      "PATCH",
      `/api/public/v2/evaluation-rules/${rule.body.id}`,
      { name: "rule after patch", sampling: 0.5 },
      auth,
    );
    expect(response.body).toMatchObject({
      id: rule.body.id,
      name: "rule after patch",
      sampling: 0.5,
    });

    const contradictory = await makeAPICall(
      "PATCH",
      `/api/public/v2/evaluation-rules/${rule.body.id}`,
      { enabled: true, evaluatorAssignments: [] },
      auth,
    );
    expect(contradictory.status).toBe(400);
    expect(PublicApiError.parse(contradictory.body)).toMatchObject({
      code: "invalid_request",
      message:
        "An enabled evaluation rule requires at least one evaluator assignment",
    });

    const detached = await makeZodVerifiedAPICall(
      EvaluationRule,
      "PATCH",
      `/api/public/v2/evaluation-rules/${rule.body.id}`,
      { evaluatorAssignments: [] },
      auth,
    );
    expect(detached.body).toMatchObject({
      enabled: false,
      evaluatorAssignments: [],
    });

    const enableWithoutAssignments = await makeAPICall(
      "PATCH",
      `/api/public/v2/evaluation-rules/${rule.body.id}`,
      { enabled: true },
      auth,
    );
    expect(enableWithoutAssignments.status).toBe(400);

    const storedExperimentRule = await prisma.evaluationRule.create({
      data: {
        projectId,
        name: "stored experiment rule",
        targetObject: EvalTargetObject.EVENT,
        status: "INACTIVE",
        filter: [
          {
            type: "boolean",
            column: "isExperimentItemRootSpan",
            operator: "=",
            value: true,
          },
        ],
        sampling: 1,
        delay: 0,
        timeScope: ["NEW"],
      },
    });
    const experimentResponse = await makeZodVerifiedAPICall(
      EvaluationRule,
      "PATCH",
      `/api/public/v2/evaluation-rules/${storedExperimentRule.id}`,
      { filter: [] },
      auth,
    );
    expect(experimentResponse.body.filter).toEqual([]);
    await expect(
      prisma.evaluationRule.findUnique({
        where: { id: storedExperimentRule.id },
        select: { targetObject: true, filter: true },
      }),
    ).resolves.toMatchObject({
      targetObject: EvalTargetObject.EVENT,
      filter: [],
    });
  });

  it("matches the existing legacy rule update restrictions", async () => {
    const { auth, projectId } = await createOrgProjectAndApiKey();
    const legacy = await createLegacyRule(projectId, "legacy patch rule");

    const missing = await makeAPICall(
      "PATCH",
      `/api/public/v2/evaluation-rules/${randomUUID()}`,
      { name: "missing rule" },
      auth,
    );
    expect(missing.status).toBe(404);

    const legacyResponse = await makeZodVerifiedAPICall(
      EvaluationRule,
      "PATCH",
      `/api/public/v2/evaluation-rules/${legacy.id}`,
      { enabled: false },
      auth,
    );
    expect(legacyResponse.body).toMatchObject({
      id: legacy.id,
      enabled: false,
    });

    const unsupportedUpdate = await makeAPICall(
      "PATCH",
      `/api/public/v2/evaluation-rules/${legacy.id}`,
      { name: "mutated legacy rule" },
      auth,
    );
    expect(unsupportedUpdate.status).toBe(400);
    await expect(
      prisma.evaluationRule.findUnique({ where: { id: legacy.id } }),
    ).resolves.toMatchObject({
      name: "legacy patch rule",
      status: "INACTIVE",
      targetObject: EvalTargetObject.TRACE,
    });
  });

  it("deletes an evaluation rule", async () => {
    const { auth } = await createOrgProjectAndApiKey();
    const evaluator = await createCodeEvaluator("deleted rule evaluator", auth);
    const rule = await createEvaluationRule({
      name: "deleted rule",
      evaluatorId: evaluator.body.id,
      auth,
    });

    const response = await makeZodVerifiedAPICall(
      DeleteEvaluationRuleResponse,
      "DELETE",
      `/api/public/v2/evaluation-rules/${rule.body.id}`,
      undefined,
      auth,
    );
    expect(response.body.id).toBe(rule.body.id);

    const get = await makeAPICall(
      "GET",
      `/api/public/v2/evaluation-rules/${rule.body.id}`,
      undefined,
      auth,
    );
    expect(get.status).toBe(404);
  });

  it("deletes legacy rules and returns 404 for missing rules", async () => {
    const { auth, projectId } = await createOrgProjectAndApiKey();
    const legacy = await createLegacyRule(projectId, "legacy delete rule");
    const missing = await makeAPICall(
      "DELETE",
      `/api/public/v2/evaluation-rules/${randomUUID()}`,
      undefined,
      auth,
    );
    expect(missing.status).toBe(404);

    const legacyResponse = await makeZodVerifiedAPICall(
      DeleteEvaluationRuleResponse,
      "DELETE",
      `/api/public/v2/evaluation-rules/${legacy.id}`,
      undefined,
      auth,
    );
    expect(legacyResponse.body.id).toBe(legacy.id);
    await expect(
      prisma.evaluationRule.findUnique({ where: { id: legacy.id } }),
    ).resolves.toBeNull();
  });
});

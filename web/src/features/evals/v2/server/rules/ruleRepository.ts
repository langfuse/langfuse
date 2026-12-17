import {
  JobConfigState,
  Prisma,
  type PrismaClient,
} from "@langfuse/shared/src/db";
import {
  coerceLegacyEmptyMetadataFilters,
  EvalTargetObject,
  EvalTemplateType,
  type FilterState,
  type ObservationVariableMapping,
} from "@langfuse/shared";
import {
  compilePrismaFilters,
  escapeSqlLikePattern,
  stringFilterToPrisma,
  stringOptionsFilterToPrisma,
  type PrismaFilterColumnHandlers,
} from "@langfuse/shared/src/server";
import type {
  CreateRuleInput,
  CreateTraceTranscriptRuleInput,
  ListRulesInput,
  RuleAssignmentInput,
  RuleSelectionInput,
  UpdateRuleInput,
} from "./ruleTypes";
import { creatorOptionsWhere, creatorWhere } from "../creatorFilterPrisma";
import { batchEligibleEvaluatorWhere } from "../evaluators/evaluatorRepository";
import { filtersMatch } from "./ruleFilterMatching";

export type RulePrisma = PrismaClient | Prisma.TransactionClient;

const MAX_REUSABLE_FILTER_CANDIDATES = 20;

/** Per-target opt-ins; transcript rules are hidden by default. */
export type RuleVisibility = {
  includeTraceTranscriptRules?: boolean;
  includeSessionTranscriptRules?: boolean;
};

export function hiddenRuleTargetObjects(
  visibility?: RuleVisibility,
): EvalTargetObject[] {
  return [
    ...(visibility?.includeTraceTranscriptRules
      ? []
      : [EvalTargetObject.TRACE_TRANSCRIPT]),
    ...(visibility?.includeSessionTranscriptRules
      ? []
      : [EvalTargetObject.SESSION_TRANSCRIPT]),
  ];
}

/**
 * FACET (Topics) rules are always excluded; transcript rules too, unless the
 * caller opts in through `RuleVisibility`.
 */
export function visibleRuleWhere(visibility?: RuleVisibility) {
  const hiddenTargetObjects = hiddenRuleTargetObjects(visibility);
  return {
    assignments: { none: { evaluator: { type: EvalTemplateType.FACET } } },
    ...(hiddenTargetObjects.length > 0
      ? { targetObject: { notIn: hiddenTargetObjects } }
      : {}),
  } satisfies Prisma.EvaluationRuleWhereInput;
}

const latestVersion = {
  orderBy: { version: "desc" as const },
  take: 1,
  select: { id: true, version: true, variableMapping: true },
};

const assignmentInclude = {
  orderBy: { createdAt: "asc" as const },
  include: {
    evaluator: {
      select: {
        id: true,
        name: true,
        type: true,
        versions: latestVersion,
      },
    },
  },
};

const ruleInclude = {
  createdByUser: { select: { id: true, name: true, email: true } },
  assignments: assignmentInclude,
} satisfies Prisma.EvaluationRuleInclude;

const upgradeRequiredRuleCondition = {
  targetObject: {
    in: [EvalTargetObject.TRACE, EvalTargetObject.DATASET],
  },
  status: JobConfigState.ACTIVE,
  timeScope: { has: "NEW" },
} satisfies Prisma.EvaluationRuleWhereInput;

function jsonValue(
  value: unknown,
): Prisma.InputJsonValue | typeof Prisma.DbNull {
  return value === null ? Prisma.DbNull : (value as Prisma.InputJsonValue);
}

function ruleWhere(params: {
  projectId: string;
  search?: string;
  enabled?: boolean;
  targetObjects?: EvalTargetObject[];
  filter?: FilterState;
  visibility?: RuleVisibility;
}): Prisma.EvaluationRuleWhereInput {
  const handlers = {
    name: {
      string: (filter) => ({ name: stringFilterToPrisma(filter) }),
      stringOptions: (filter) => ({
        name: stringOptionsFilterToPrisma(filter),
      }),
    },
    creator: {
      string: creatorWhere,
      stringOptions: creatorOptionsWhere,
    },
    enabled: {
      boolean: (filter) => {
        const enabled = filter.operator === "=" ? filter.value : !filter.value;
        return {
          status: enabled ? JobConfigState.ACTIVE : JobConfigState.INACTIVE,
        };
      },
    },
    upgradeRequired: {
      boolean: (filter) => {
        const required = filter.operator === "=" ? filter.value : !filter.value;
        return required
          ? upgradeRequiredRuleCondition
          : { NOT: upgradeRequiredRuleCondition };
      },
    },
  } satisfies Record<
    string,
    PrismaFilterColumnHandlers<Prisma.EvaluationRuleWhereInput>
  >;

  return {
    projectId: params.projectId,
    ...visibleRuleWhere(params.visibility),
    ...(params.search
      ? {
          name: {
            contains: escapeSqlLikePattern(params.search),
            mode: "insensitive" as const,
          },
        }
      : {}),
    ...(params.enabled === undefined
      ? {}
      : {
          status: params.enabled
            ? JobConfigState.ACTIVE
            : JobConfigState.INACTIVE,
        }),
    AND: [
      ...(params.targetObjects === undefined
        ? []
        : [{ targetObject: { in: params.targetObjects } }]),
      ...compilePrismaFilters<Prisma.EvaluationRuleWhereInput>(
        params.filter ?? [],
        handlers,
      ),
    ],
  };
}

export type ListRulesPageInput = Omit<ListRulesInput, "targetObjects"> & {
  targetObjects?: EvalTargetObject[];
};

export async function listRules(params: {
  prisma: PrismaClient;
  input: ListRulesPageInput;
  visibility?: RuleVisibility;
}) {
  const where = ruleWhere({ ...params.input, visibility: params.visibility });
  const requestedOrder = params.input.orderBy;
  const orderColumn =
    requestedOrder?.column === "enabled"
      ? "status"
      : (requestedOrder?.column ?? "createdAt");
  const orderDirection = requestedOrder?.order.toLowerCase() ?? "desc";
  const [rules, totalItems] = await Promise.all([
    params.prisma.evaluationRule.findMany({
      where,
      orderBy: [{ [orderColumn]: orderDirection }, { id: "desc" }],
      skip: (params.input.page - 1) * params.input.limit,
      take: params.input.limit,
      include: ruleInclude,
    }),
    params.prisma.evaluationRule.count({ where }),
  ]);
  return { rules, totalItems };
}

export type ListRulesCursorInput = Omit<ListRulesPageInput, "page"> & {
  cursor?: { createdAt: Date; id: string };
};

export async function listRulesCursor(params: {
  prisma: PrismaClient;
  input: ListRulesCursorInput;
  visibility?: RuleVisibility;
}) {
  const baseWhere = ruleWhere({
    ...params.input,
    visibility: params.visibility,
  });
  const where: Prisma.EvaluationRuleWhereInput = params.input.cursor
    ? {
        AND: [
          baseWhere,
          {
            OR: [
              { createdAt: { lt: params.input.cursor.createdAt } },
              {
                createdAt: params.input.cursor.createdAt,
                id: { lt: params.input.cursor.id },
              },
            ],
          },
        ],
      }
    : baseWhere;
  const records = await params.prisma.evaluationRule.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: params.input.limit + 1,
    include: ruleInclude,
  });
  const hasMore = records.length > params.input.limit;
  const rules = records.slice(0, params.input.limit);
  const last = rules.at(-1);
  return {
    rules,
    nextCursor:
      hasMore && last ? { createdAt: last.createdAt, id: last.id } : undefined,
  };
}

export async function listReusableFilterCandidates(params: {
  prisma: PrismaClient;
  projectId: string;
}) {
  const rules = await params.prisma.evaluationRule.findMany({
    where: {
      projectId: params.projectId,
      ...visibleRuleWhere(),
      targetObject: {
        in: [EvalTargetObject.EVENT, EvalTargetObject.EXPERIMENT],
      },
    },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: MAX_REUSABLE_FILTER_CANDIDATES,
    select: {
      id: true,
      filter: true,
      updatedAt: true,
      assignments: {
        where: {
          projectId: params.projectId,
          evaluator: {
            projectId: params.projectId,
            ...batchEligibleEvaluatorWhere,
          },
        },
        select: { evaluatorId: true },
      },
    },
  });

  return rules;
}

// Older rules stored the dataset condition under these column names.
const EXPERIMENT_DATASET_FILTER_COLUMNS = [
  "experimentDatasetId",
  "Dataset",
  "datasetId",
];

export function listRulesForExperimentDataset(params: {
  prisma: PrismaClient;
  projectId: string;
  datasetId: string;
}) {
  return params.prisma.evaluationRule.findMany({
    where: {
      projectId: params.projectId,
      ...visibleRuleWhere(),
      AND: [
        {
          OR: [
            { targetObject: EvalTargetObject.EXPERIMENT },
            {
              targetObject: EvalTargetObject.EVENT,
              filter: {
                array_contains: [
                  {
                    column: "isExperimentItemRootSpan",
                    type: "boolean",
                    operator: "=",
                    value: true,
                  },
                ],
              },
            },
          ],
        },
        {
          OR: EXPERIMENT_DATASET_FILTER_COLUMNS.map((column) => ({
            filter: {
              array_contains: [
                {
                  column,
                  type: "stringOptions",
                  operator: "any of",
                  value: [params.datasetId],
                },
              ],
            },
          })),
        },
      ],
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    include: ruleInclude,
  });
}

export async function listRuleFilterOptions(params: {
  prisma: PrismaClient;
  projectId: string;
  visibility?: RuleVisibility;
}) {
  const [rules, upgradeRequiredRule] = await Promise.all([
    params.prisma.evaluationRule.findMany({
      where: {
        projectId: params.projectId,
        ...visibleRuleWhere(params.visibility),
      },
      select: {
        name: true,
        createdByUser: { select: { id: true, name: true, email: true } },
      },
    }),
    params.prisma.evaluationRule.findFirst({
      where: {
        projectId: params.projectId,
        ...visibleRuleWhere(params.visibility),
        ...upgradeRequiredRuleCondition,
      },
      select: { id: true },
    }),
  ]);

  return {
    name: [...new Set(rules.map(({ name }) => name))].sort(),
    creator: [
      ...new Set(
        rules.map(
          ({ createdByUser }) =>
            createdByUser?.name ?? createdByUser?.email ?? "API",
        ),
      ),
    ].sort(),
    hasUpgradeRequired: upgradeRequiredRule !== null,
  };
}

export function findRule(params: {
  prisma: RulePrisma;
  projectId: string;
  ruleId: string;
  visibility?: RuleVisibility;
}) {
  return params.prisma.evaluationRule.findFirst({
    where: {
      id: params.ruleId,
      projectId: params.projectId,
      ...visibleRuleWhere(params.visibility),
    },
    include: ruleInclude,
  });
}

/** The row just written, including a transcript target the list hides. */
export function findWrittenRule(params: {
  prisma: RulePrisma;
  projectId: string;
  ruleId: string;
}) {
  return params.prisma.evaluationRule.findFirst({
    where: {
      id: params.ruleId,
      projectId: params.projectId,
    },
    include: ruleInclude,
  });
}

export async function findActiveRuleWithMatchingFilterAndSampling(params: {
  prisma: PrismaClient;
  projectId: string;
  filter: FilterState;
  sampling: number;
  targetObject?:
    | typeof EvalTargetObject.EVENT
    | typeof EvalTargetObject.TRACE_TRANSCRIPT;
  visibility?: RuleVisibility;
}) {
  const rules = await params.prisma.evaluationRule.findMany({
    where: {
      projectId: params.projectId,
      ...visibleRuleWhere(params.visibility),
      AND: [{ targetObject: params.targetObject ?? EvalTargetObject.EVENT }],
      status: JobConfigState.ACTIVE,
      sampling: params.sampling,
    },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      filter: true,
      assignments: { select: { evaluatorId: true } },
    },
  });

  return (
    rules.find((rule) =>
      filtersMatch(
        coerceLegacyEmptyMetadataFilters(rule.filter) as FilterState,
        params.filter,
      ),
    ) ?? null
  );
}

export function createRule(params: {
  prisma: RulePrisma;
  input: CreateRuleInput | CreateTraceTranscriptRuleInput;
  createdByUserId: string | null;
}) {
  return params.prisma.evaluationRule.create({
    data: {
      projectId: params.input.projectId,
      createdByUserId: params.createdByUserId,
      name: params.input.name,
      status: params.input.enabled
        ? JobConfigState.ACTIVE
        : JobConfigState.INACTIVE,
      targetObject: params.input.targetObject,
      filter: params.input.filter as Prisma.InputJsonValue,
      sampling: params.input.sampling,
      delay: 0,
      timeScope: ["NEW"],
      assignments: {
        create: params.input.evaluatorAssignments.map((assignment) => ({
          projectId: params.input.projectId,
          evaluatorId: assignment.evaluatorId,
          variableMapping: jsonValue(assignment.variableMapping),
        })),
      },
    },
    include: ruleInclude,
  });
}

export function updateRule(params: {
  prisma: RulePrisma;
  input: Omit<UpdateRuleInput, "targetObject">;
  targetObject?: EvalTargetObject;
  filter?: Prisma.InputJsonValue;
  visibility?: RuleVisibility;
}) {
  return params.prisma.evaluationRule.update({
    where: {
      id: params.input.ruleId,
      projectId: params.input.projectId,
      ...visibleRuleWhere(params.visibility),
    },
    data: {
      ...(params.targetObject === undefined
        ? {}
        : { targetObject: params.targetObject }),
      ...(params.input.name === undefined ? {} : { name: params.input.name }),
      ...(params.filter === undefined ? {} : { filter: params.filter }),
      ...(params.input.sampling === undefined
        ? {}
        : { sampling: params.input.sampling }),
      ...(params.input.enabled === undefined
        ? {}
        : {
            status: params.input.enabled
              ? JobConfigState.ACTIVE
              : JobConfigState.INACTIVE,
          }),
    },
    include: ruleInclude,
  });
}

export function setRuleStatus(params: {
  prisma: RulePrisma;
  projectId: string;
  ruleIds?: string[];
  enabled: boolean;
  sampling?: number;
  unassignedOnly?: boolean;
  visibility?: RuleVisibility;
}) {
  const status = params.enabled
    ? JobConfigState.ACTIVE
    : JobConfigState.INACTIVE;
  // The zero-assignment cleanup covers transcript rules too; its AND predicate
  // keeps the FACET exclusion, so Topics rules stay untouched.
  const visibility = params.unassignedOnly
    ? { includeTraceTranscriptRules: true, includeSessionTranscriptRules: true }
    : params.visibility;
  return params.prisma.evaluationRule.updateMany({
    where: {
      projectId: params.projectId,
      ...visibleRuleWhere(visibility),
      ...(params.ruleIds === undefined ? {} : { id: { in: params.ruleIds } }),
      ...(params.unassignedOnly
        ? { AND: [{ assignments: { none: {} } }] }
        : {}),
      ...(params.sampling === undefined ? { status: { not: status } } : {}),
    },
    data: {
      status,
      ...(params.sampling === undefined ? {} : { sampling: params.sampling }),
    },
  });
}

export async function deleteRule(params: {
  prisma: RulePrisma;
  projectId: string;
  ruleId: string;
  visibility?: RuleVisibility;
}) {
  const result = await params.prisma.evaluationRule.deleteMany({
    where: {
      id: params.ruleId,
      projectId: params.projectId,
      ...visibleRuleWhere(params.visibility),
    },
  });
  if (result.count === 0) return false;

  // Executions carry no foreign key to the rule, so they have to go explicitly
  // or they keep showing up in the eval log of a deleted rule.
  await params.prisma.jobExecution.deleteMany({
    where: { projectId: params.projectId, jobConfigurationId: params.ruleId },
  });
  return true;
}

export async function deleteRules(params: {
  prisma: RulePrisma;
  projectId: string;
  ruleIds: string[];
  visibility?: RuleVisibility;
}) {
  const visibleIds = await params.prisma.evaluationRule.findMany({
    where: {
      projectId: params.projectId,
      id: { in: params.ruleIds },
      ...visibleRuleWhere(params.visibility),
    },
    select: { id: true },
  });
  const ruleIds = visibleIds.map(({ id }) => id);
  if (ruleIds.length === 0) return 0;

  const result = await params.prisma.evaluationRule.deleteMany({
    where: {
      projectId: params.projectId,
      id: { in: ruleIds },
      ...visibleRuleWhere(params.visibility),
    },
  });
  await params.prisma.jobExecution.deleteMany({
    where: {
      projectId: params.projectId,
      jobConfigurationId: { in: ruleIds },
    },
  });
  return result.count;
}

export async function listSelectedRuleIds(params: {
  prisma: RulePrisma;
  input: RuleSelectionInput;
  visibility?: RuleVisibility;
}) {
  if ("ruleIds" in params.input) {
    const rules = await params.prisma.evaluationRule.findMany({
      where: {
        projectId: params.input.projectId,
        id: { in: params.input.ruleIds },
        ...visibleRuleWhere(params.visibility),
      },
      select: { id: true },
    });
    return rules.map(({ id }) => id);
  }
  const rules = await params.prisma.evaluationRule.findMany({
    where: ruleWhere({ ...params.input, visibility: params.visibility }),
    select: { id: true },
  });
  return rules.map(({ id }) => id);
}

export function listRuleAssignments(params: {
  prisma: RulePrisma;
  projectId: string;
  ruleIds: string[];
  enabled?: boolean;
  visibility?: RuleVisibility;
}) {
  return params.prisma.evaluationRule.findMany({
    where: {
      projectId: params.projectId,
      id: { in: params.ruleIds },
      ...(params.enabled === undefined
        ? {}
        : {
            status: params.enabled
              ? JobConfigState.ACTIVE
              : JobConfigState.INACTIVE,
          }),
      ...visibleRuleWhere(params.visibility),
    },
    select: {
      targetObject: true,
      assignments: { select: { evaluatorId: true, variableMapping: true } },
    },
  });
}

export async function replaceAssignments(params: {
  prisma: RulePrisma;
  projectId: string;
  ruleId: string;
  assignments: RuleAssignmentInput[];
  visibility?: RuleVisibility;
}) {
  await params.prisma.evaluationRuleEvaluatorAssignment.deleteMany({
    where: {
      projectId: params.projectId,
      evaluationRuleId: params.ruleId,
    },
  });
  const result =
    await params.prisma.evaluationRuleEvaluatorAssignment.createMany({
      data: params.assignments.map((assignment) => ({
        projectId: params.projectId,
        evaluationRuleId: params.ruleId,
        evaluatorId: assignment.evaluatorId,
        variableMapping: jsonValue(assignment.variableMapping),
      })),
    });
  if (params.assignments.length === 0) {
    await setRuleStatus({
      prisma: params.prisma,
      projectId: params.projectId,
      ruleIds: [params.ruleId],
      enabled: false,
      visibility: params.visibility,
    });
  }
  return result;
}

export function attachEvaluator(params: {
  prisma: RulePrisma;
  projectId: string;
  ruleId: string;
  assignment: RuleAssignmentInput;
}) {
  return params.prisma.evaluationRuleEvaluatorAssignment.create({
    data: {
      projectId: params.projectId,
      evaluationRuleId: params.ruleId,
      evaluatorId: params.assignment.evaluatorId,
      variableMapping: jsonValue(params.assignment.variableMapping),
    },
  });
}

export async function detachEvaluator(params: {
  prisma: RulePrisma;
  projectId: string;
  ruleId: string;
  evaluatorId: string;
  visibility?: RuleVisibility;
}) {
  const result =
    await params.prisma.evaluationRuleEvaluatorAssignment.deleteMany({
      where: {
        projectId: params.projectId,
        evaluationRuleId: params.ruleId,
        evaluatorId: params.evaluatorId,
      },
    });
  if (result.count > 0) {
    await setRuleStatus({
      prisma: params.prisma,
      projectId: params.projectId,
      ruleIds: [params.ruleId],
      enabled: false,
      unassignedOnly: true,
      visibility: params.visibility,
    });
  }
  return result.count > 0;
}

export async function countRulesForEvaluators(params: {
  prisma: RulePrisma;
  projectId: string;
  evaluatorIds: string[];
  visibility?: RuleVisibility;
}) {
  if (params.evaluatorIds.length === 0) return {};

  const counts = await params.prisma.evaluationRuleEvaluatorAssignment.groupBy({
    by: ["evaluatorId"],
    where: {
      projectId: params.projectId,
      evaluatorId: { in: params.evaluatorIds },
      evaluator: { type: { not: EvalTemplateType.FACET } },
      evaluationRule: visibleRuleWhere(params.visibility),
    },
    _count: { _all: true },
  });

  return Object.fromEntries(
    counts.map((count) => [count.evaluatorId, count._count._all]),
  );
}

export async function listRulesForEvaluator(params: {
  prisma: RulePrisma;
  projectId: string;
  evaluatorId: string;
  visibility?: RuleVisibility;
}) {
  const assignments =
    await params.prisma.evaluationRuleEvaluatorAssignment.findMany({
      where: {
        projectId: params.projectId,
        evaluatorId: params.evaluatorId,
        evaluator: {
          projectId: params.projectId,
          type: { not: EvalTemplateType.FACET },
        },
        evaluationRule: {
          projectId: params.projectId,
          ...visibleRuleWhere(params.visibility),
        },
      },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        variableMapping: true,
        evaluationRule: {
          select: {
            id: true,
            name: true,
            status: true,
            targetObject: true,
            timeScope: true,
            filter: true,
            sampling: true,
          },
        },
      },
    });
  return assignments.map(
    ({ evaluationRule, variableMapping, ...assignment }) => ({
      ...assignment,
      variableMapping: variableMapping as ObservationVariableMapping[] | null,
      evaluationRule: {
        id: evaluationRule.id,
        name: evaluationRule.name,
        enabled: evaluationRule.status === JobConfigState.ACTIVE,
        targetObject: evaluationRule.targetObject,
        timeScope: evaluationRule.timeScope,
        filter: evaluationRule.filter as FilterState,
        sampling: evaluationRule.sampling.toNumber(),
      },
    }),
  );
}

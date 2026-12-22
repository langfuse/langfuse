import { createHash } from "node:crypto";
import { z } from "zod";
import { JobConfigState, prisma, Prisma } from "../../db";
import {
  BUILT_IN_TOPIC_FACETS,
  DEFAULT_TOPIC_FACET_OUTPUT_CONFIG,
  DEFAULT_TOPIC_RULE_NAME,
  latestReleasedBuiltInTopicFacetVersion,
  TOPICS_MAX_RULES,
  topicFacetLabelValues,
  topicFacetOutputDefinitionSchema,
  topicFacetOutputConfigSchema,
  topicLabelColorSchema,
  topicRuleSettingsSchema,
  topicTimeRangeSchema,
  sameTopicGeometry,
  type OrganizationTopicsSettings,
  type TopicFacet,
  type TopicFacetOutputDefinition,
  type TopicFacetOutputConfig,
  type TopicFacetVersion,
  type TopicRun,
  type TopicRule,
  type TopicDefinition,
} from "../../topics";
import { isEqual } from "lodash";
import {
  getTopicDefinitions,
  normalizeTopicDefinitionCosts,
  getTopicNames,
  writeTopicDefinitions,
} from "./clickhouse";
import { InvalidRequestError } from "../../errors/InvalidRequestError";
import { LangfuseConflictError } from "../../errors/ConflictError";
import { liveOpenRunWhere } from "./open-runs";
import { LangfuseNotFoundError } from "../../errors/NotFoundError";
import { EvalTargetObject } from "../../features/evals/types";
import { topicRuleWhere } from "./processing-gate";
import { getProjectTopicsPolicy } from "./organization-settings";
import { readUntilVisible } from "./read-after-write";
import { logger } from "../logger";
import { recordIncrement } from "../instrumentation";
import { invalidateProjectEvalConfigCaches } from "../evalJobConfigCache";
import { clearTopicRuleSetup } from "./rule-setup";
import { clearTopicRuleRefreshCooldown } from "./rule-refresh";

type FacetVersionRow = Prisma.EvaluatorVersionGetPayload<object>;
type FacetRow = Prisma.EvaluatorGetPayload<{
  include: { versions: true; facetOutputConfig: true };
}>;

// Stored rows are partial overrides; a malformed part falls back to the defaults.
const storedClusteringSchema = z
  .object({ mode: z.enum(["per_label", "global"]).optional() })
  .catch({});
const storedDisplaySchema = z
  .object({
    hiddenLabels: z.array(z.string()).optional(),
    // A color this build does not know leaves its label on the automatic color.
    labelColors: z
      .record(z.string(), z.unknown())
      .transform((colors) =>
        Object.fromEntries(
          Object.entries(colors).flatMap(([label, color]) => {
            const parsed = topicLabelColorSchema.safeParse(color);
            return parsed.success ? [[label, parsed.data] as const] : [];
          }),
        ),
      )
      .optional(),
  })
  .catch({});
type RunRow = Prisma.TopicClusteringRunGetPayload<object>;

function parseFacetOutputDefinition(
  raw: Prisma.JsonValue | null | undefined,
): TopicFacetOutputDefinition | null {
  const parsed = topicFacetOutputDefinitionSchema.safeParse(raw);
  return parsed.success && parsed.data.labels ? parsed.data : null;
}

/** Only definitions with labels are kept; anything else is a plain facet. */
function normalizeFacetOutputDefinition(
  outputDefinition: TopicFacetOutputDefinition | null | undefined,
): TopicFacetOutputDefinition | null {
  if (!outputDefinition) return null;
  const parsed = topicFacetOutputDefinitionSchema.parse(outputDefinition);
  return parsed.labels ? parsed : null;
}

export function serializeFacetOutputDefinition(
  outputDefinition: TopicFacetOutputDefinition | null | undefined,
): Prisma.InputJsonValue | typeof Prisma.DbNull {
  return normalizeFacetOutputDefinition(outputDefinition) ?? Prisma.DbNull;
}

function facetVersion(
  row: FacetVersionRow,
  projectId: string,
): TopicFacetVersion {
  if (row.prompt === null) throw new Error("Facet version has no prompt.");
  return {
    projectId,
    facetId: row.evaluatorId,
    version: row.version,
    prompt: row.prompt,
    outputDefinition: parseFacetOutputDefinition(row.outputDefinition),
    createdAt: row.createdAt.toISOString(),
  };
}

/** The stored output config over the built-in or plain defaults. */
function facetOutputConfig(row: FacetRow): TopicFacetOutputConfig {
  const newest = row.versions.reduce<FacetVersionRow | undefined>(
    (max, version) => (!max || version.version > max.version ? version : max),
    undefined,
  );
  const builtIn = row.isBuiltIn
    ? BUILT_IN_TOPIC_FACETS.find(
        ({ name }) => name === row.name,
      )?.versions.find(({ version }) => version === newest?.version)
        ?.outputConfig
    : undefined;
  const defaults = builtIn ?? DEFAULT_TOPIC_FACET_OUTPUT_CONFIG;
  // Labels no option uses simply match nothing.
  return {
    clustering: {
      ...defaults.clustering,
      ...storedClusteringSchema.parse(row.facetOutputConfig?.clustering ?? {}),
    },
    display: {
      ...defaults.display,
      ...storedDisplaySchema.parse(row.facetOutputConfig?.display ?? {}),
    },
  };
}

type FacetConfigEdit =
  | TopicFacetOutputConfig
  | { patch: z.input<typeof topicFacetOutputConfigSchema> };

/** Merge PATCH fields against the locked row. Full editor saves replace the config. */
function serializeFacetConfigEdit(
  facet: FacetRow,
  edit: FacetConfigEdit,
  definition: TopicFacetOutputDefinition | null,
) {
  if (!("patch" in edit)) return serializeFacetOutputConfig(edit, definition);
  const current = facetOutputConfig(facet);
  const { hiddenLabels, labelColors } = current.display;
  // Inherit settings only for labels that still exist. Validate explicit edits as usual.
  const labels = new Set(topicFacetLabelValues(definition));
  return serializeFacetOutputConfig(
    {
      clustering: { ...current.clustering, ...edit.patch.clustering },
      display: {
        hiddenLabels: hiddenLabels.filter((label) => labels.has(label)),
        labelColors:
          labelColors &&
          Object.fromEntries(
            Object.entries(labelColors).filter(([label]) => labels.has(label)),
          ),
        ...edit.patch.display,
      },
    },
    definition,
  );
}

/** Rejects an output config that names labels the facet version does not define. */
function serializeFacetOutputConfig(
  outputConfig: TopicFacetOutputConfig,
  outputDefinition: TopicFacetOutputDefinition | null,
): { clustering: Prisma.InputJsonValue; display: Prisma.InputJsonValue } {
  const parsed = topicFacetOutputConfigSchema.parse(outputConfig);
  const values = topicFacetLabelValues(outputDefinition);
  if (
    [
      ...parsed.display.hiddenLabels,
      ...Object.keys(parsed.display.labelColors ?? {}),
    ].some((label) => !values.includes(label))
  )
    throw new InvalidRequestError(
      "The output config names a label the facet lacks.",
    );
  return { clustering: parsed.clustering, display: parsed.display };
}

async function upsertFacetOutputConfig(
  tx: Prisma.TransactionClient,
  input: { projectId: string; facetId: string },
  config: { clustering: Prisma.InputJsonValue; display: Prisma.InputJsonValue },
) {
  await tx.facetEvaluatorOutputConfig.upsert({
    where: { evaluatorId: input.facetId },
    create: {
      evaluatorId: input.facetId,
      projectId: input.projectId,
      ...config,
    },
    update: config,
  });
}

function topicFacet(row: FacetRow): TopicFacet {
  return {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    description: row.description ?? "",
    isBuiltIn: row.isBuiltIn,
    versions: row.versions.map((version) =>
      facetVersion(version, row.projectId),
    ),
    outputConfig: facetOutputConfig(row),
  };
}

/** A display edit does not create a new evaluator version but must invalidate pending edits. */
export function topicFacetRevision(
  facet: Pick<TopicFacet, "id" | "outputConfig"> & { version: number },
) {
  return createHash("sha256")
    .update(JSON.stringify([facet.id, facet.version, facet.outputConfig]))
    .digest("hex");
}

async function lockFacet(
  tx: Prisma.TransactionClient,
  input: { projectId: string; facetId: string; ifRevision?: string },
) {
  await tx.$queryRaw`SELECT id FROM evaluators
    WHERE project_id = ${input.projectId} AND id = ${input.facetId} AND type = 'FACET'
    FOR UPDATE`;
  const facet = await tx.evaluator.findFirst({
    where: { id: input.facetId, projectId: input.projectId, type: "FACET" },
    include: {
      versions: { orderBy: { version: "desc" }, take: 1 },
      facetOutputConfig: true,
    },
  });
  if (!facet)
    throw new LangfuseNotFoundError("Facet not found in this project.");
  if (
    input.ifRevision !== undefined &&
    topicFacetRevision({
      id: facet.id,
      version: facet.versions[0]?.version ?? 0,
      outputConfig: facetOutputConfig(facet),
    }) !== input.ifRevision
  )
    throw new LangfuseConflictError(
      "The facet changed. Read it again before editing.",
    );
  return facet;
}

export async function listTopicFacets(
  projectId: string,
): Promise<TopicFacet[]> {
  const rows = await prisma.evaluator.findMany({
    where: { projectId, type: "FACET" },
    include: {
      versions: { orderBy: { version: "desc" } },
      facetOutputConfig: true,
    },
    // A stable order keeps the Topics summary prompt (and its cache) identical across traces.
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  return rows.map(topicFacet);
}

export async function getTopicFacetVersion(
  projectId: string,
  facetId: string,
  version: number,
): Promise<TopicFacetVersion | null> {
  const row = await prisma.evaluatorVersion.findFirst({
    where: {
      evaluatorId: facetId,
      version,
      evaluator: { projectId, type: "FACET" },
    },
  });
  return row ? facetVersion(row, projectId) : null;
}

interface FacetVersionInput {
  projectId: string;
  prompt: string;
  /** Undefined keeps the latest version's definition; null removes it. */
  outputDefinition?: TopicFacetOutputDefinition | null;
}

export async function createTopicFacet(
  input: FacetVersionInput & {
    name: string;
    description: string;
    outputConfig?: TopicFacetOutputConfig;
  },
): Promise<TopicFacet> {
  const name = input.name.trim();
  const row = await prisma.$transaction(async (tx) => {
    // Serialize the case-insensitive name check with other creates in this project.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`topics-facet:${input.projectId}`}, 0))`;
    const names = await tx.evaluator.findMany({
      where: { projectId: input.projectId, type: "FACET" },
      select: { name: true },
    });
    if (
      names.some(
        (facet) => facet.name.trim().toLowerCase() === name.toLowerCase(),
      )
    )
      throw new LangfuseConflictError("A facet with this name already exists.");
    return tx.evaluator.create({
      data: {
        projectId: input.projectId,
        type: "FACET",
        name,
        description: input.description.trim(),
        ...(input.outputConfig
          ? {
              facetOutputConfig: {
                create: {
                  project: { connect: { id: input.projectId } },
                  ...serializeFacetOutputConfig(
                    input.outputConfig,
                    normalizeFacetOutputDefinition(input.outputDefinition),
                  ),
                },
              },
            }
          : {}),
        versions: {
          create: {
            version: 1,
            prompt: input.prompt.trim(),
            outputDefinition: serializeFacetOutputDefinition(
              input.outputDefinition,
            ),
          },
        },
      },
      include: { versions: true, facetOutputConfig: true },
    });
  });
  return topicFacet(row);
}

export async function createTopicFacetVersion(
  input: FacetVersionInput & {
    facetId: string;
    ifRevision?: string;
    /** Unversioned; undefined keeps the stored output config. */
    outputConfig?: FacetConfigEdit;
  },
): Promise<TopicFacetVersion> {
  const row = await prisma.$transaction(async (tx) => {
    const facet = await lockFacet(tx, input);
    if (facet.isBuiltIn)
      throw new InvalidRequestError("Built-in facets cannot be changed.");
    const last = facet.versions[0];
    const prompt = input.prompt.trim();
    const lastDefinition = parseFacetOutputDefinition(last?.outputDefinition);
    const definition =
      input.outputDefinition === undefined
        ? lastDefinition
        : normalizeFacetOutputDefinition(input.outputDefinition);
    if (input.outputConfig)
      await upsertFacetOutputConfig(
        tx,
        input,
        serializeFacetConfigEdit(facet, input.outputConfig, definition),
      );
    if (last?.prompt === prompt && isEqual(lastDefinition, definition))
      return last;
    return tx.evaluatorVersion.create({
      data: {
        evaluatorId: input.facetId,
        version: (last?.version ?? 0) + 1,
        prompt,
        outputDefinition: serializeFacetOutputDefinition(definition),
      },
    });
  });
  return facetVersion(row, input.projectId);
}

/** Saves a facet's unversioned output config, built-in facets included; the version stays. */
export async function updateTopicFacetOutputConfig(input: {
  projectId: string;
  facetId: string;
  outputConfig: FacetConfigEdit;
  ifRevision?: string;
}): Promise<TopicFacet> {
  const row = await prisma.$transaction(async (tx) => {
    const facet = await lockFacet(tx, input);
    await upsertFacetOutputConfig(
      tx,
      input,
      serializeFacetConfigEdit(
        facet,
        input.outputConfig,
        parseFacetOutputDefinition(facet.versions[0]?.outputDefinition),
      ),
    );
    return tx.evaluator.findUniqueOrThrow({
      where: { id: facet.id, projectId: input.projectId, type: "FACET" },
      include: {
        versions: { orderBy: { version: "desc" } },
        facetOutputConfig: true,
      },
    });
  });
  return topicFacet(row);
}

export async function ensureDefaultTopicFacets(
  projectId: string,
): Promise<TopicFacet[]> {
  const presets = BUILT_IN_TOPIC_FACETS;
  const facets = await listTopicFacets(projectId);
  if (
    presets.every((preset) =>
      facets.some((facet) => facet.isBuiltIn && facet.name === preset.name),
    )
  )
    return facets;
  await prisma.$transaction(async (tx) => {
    const projects = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM projects WHERE id = ${projectId} FOR UPDATE`;
    if (projects.length === 0)
      throw new InvalidRequestError("Project not found.");
    const existing = await tx.evaluator.findMany({
      where: { projectId, type: "FACET", isBuiltIn: true },
      select: { name: true },
    });
    for (const preset of presets) {
      const latest = latestReleasedBuiltInTopicFacetVersion(preset);
      if (!existing.some((facet) => facet.name === preset.name))
        await tx.evaluator.create({
          data: {
            projectId,
            name: preset.name,
            description: preset.description,
            type: "FACET",
            isBuiltIn: true,
            versions: {
              create: {
                // Numbered like the catalog, so a version compares across projects.
                version: latest.version,
                prompt: latest.prompt,
                outputDefinition: serializeFacetOutputDefinition(
                  latest.outputDefinition,
                ),
              },
            },
          },
        });
    }
  });
  return listTopicFacets(projectId);
}

type RuleRow = Prisma.EvaluationRuleGetPayload<{
  include: { assignments: true };
}>;
const topicRule = (row: RuleRow): TopicRule => ({
  id: row.id,
  projectId: row.projectId,
  name: row.name,
  ...topicRuleSettingsSchema.parse({
    filter: row.filter,
    sampling: Number(row.sampling),
  }),
  facetIds: row.assignments.map((assignment) => assignment.evaluatorId),
  updatedAt: row.updatedAt.toISOString(),
  createdAt: row.createdAt.toISOString(),
  enabled: row.status === "ACTIVE",
});

/** Management reads retain all rules; processing excludes paused or policy-blocked rules. */
export async function listTopicRules(
  projectId: string,
  { activeOnly = false }: { activeOnly?: boolean } = {},
): Promise<TopicRule[]> {
  const rules = (
    await prisma.evaluationRule.findMany({
      where: {
        ...topicRuleWhere(projectId),
        ...(activeOnly ? { status: JobConfigState.ACTIVE } : {}),
      },
      include: { assignments: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    })
  ).map(topicRule);
  if (
    activeOnly &&
    rules.some((rule) => rule.filter.length === 0) &&
    (await getProjectTopicsPolicy(projectId)).requireFilter
  )
    return rules.filter((rule) => rule.filter.length > 0);
  return rules;
}

export async function setTopicRuleEnabled(
  projectId: string,
  id: string,
  enabled: boolean,
): Promise<TopicRule> {
  const updated = await prisma.$transaction(async (tx) => {
    await lockProjectTopicRule(tx, projectId);
    if (enabled) {
      const rule = await tx.evaluationRule.findFirst({
        where: { ...topicRuleWhere(projectId), id },
        select: { filter: true },
      });
      if (!rule)
        throw new LangfuseNotFoundError(
          "Topic rule not found in this project.",
        );
      validateTopicRulePolicy(
        await getProjectTopicsPolicy(projectId, tx),
        rule,
      );
    }
    return tx.evaluationRule.updateMany({
      where: { ...topicRuleWhere(projectId), id },
      data: { status: enabled ? "ACTIVE" : "INACTIVE" },
    });
  });
  if (!updated.count)
    throw new LangfuseNotFoundError("Topic rule not found in this project.");
  await invalidateProjectEvalConfigCaches(projectId);
  return (await getTopicRule(projectId, id))!;
}

export async function deleteTopicRule(
  projectId: string,
  id: string,
  ifRevision?: string,
): Promise<TopicRule> {
  const deleted = await prisma.$transaction(async (tx) => {
    await lockProjectTopicRule(tx, projectId);
    const existing = await tx.evaluationRule.findFirst({
      where: { ...topicRuleWhere(projectId), id },
      include: { assignments: true },
    });
    if (!existing)
      throw new LangfuseNotFoundError("Topic rule not found in this project.");
    if (ifRevision !== undefined) {
      if (existing.updatedAt.toISOString() !== ifRevision)
        throw new LangfuseConflictError(
          "The map changed. Read it again before deleting.",
        );
      if (
        await tx.topicClusteringRun.count({
          where: { projectId, ruleId: id, ...liveOpenRunWhere(new Date()) },
        })
      )
        throw new LangfuseConflictError("The map is being refreshed.");
    }
    await tx.evaluationRule.delete({ where: { id: existing.id, projectId } });
    // TopicClusteringRun has no FK on ruleId, so delete its rows explicitly.
    await tx.topicClusteringRun.deleteMany({
      where: { projectId, ruleId: existing.id },
    });
    return topicRule(existing);
  });
  await invalidateProjectEvalConfigCaches(projectId);
  await Promise.allSettled([
    clearTopicRuleSetup(projectId, id),
    clearTopicRuleRefreshCooldown(projectId, id),
  ]);
  return deleted;
}

/** Latest finished refit per rule, for "Updated … · next refit in …". */
export async function getTopicRuleRefits(
  projectId: string,
): Promise<Map<string, Date>> {
  const rules = await listTopicRules(projectId);
  const refits = new Map<string, Date>();
  for (const rule of rules) {
    const run = await prisma.topicClusteringRun.findFirst({
      where: {
        projectId,
        status: "completed",
        ruleId: rule.id,
      },
      orderBy: { finishedAt: "desc" },
      select: { finishedAt: true },
    });
    if (run?.finishedAt) refits.set(rule.id, run.finishedAt);
  }
  return refits;
}

export async function getTopicRule(
  projectId: string,
  id: string,
): Promise<TopicRule | null> {
  const row = await prisma.evaluationRule.findFirst({
    where: { ...topicRuleWhere(projectId), id },
    include: { assignments: true },
  });
  return row ? topicRule(row) : null;
}

/** Treat a blocked map like a paused one without changing the user's setting. */
export async function getTopicRuleForProcessing(projectId: string, id: string) {
  const rule = await getTopicRule(projectId, id);
  if (
    rule &&
    rule.filter.length === 0 &&
    (await getProjectTopicsPolicy(projectId)).requireFilter
  )
    return { ...rule, enabled: false };
  return rule;
}

export function validateTopicRulePolicy(
  policy: Pick<OrganizationTopicsSettings, "requireFilter" | "maxSampling">,
  rule: { filter: unknown; sampling?: number },
) {
  if (
    policy.requireFilter &&
    (!Array.isArray(rule.filter) || rule.filter.length === 0)
  )
    throw new InvalidRequestError(
      "Your organization requires a filter on every live map.",
    );
  if (
    rule.sampling !== undefined &&
    policy.maxSampling !== null &&
    rule.sampling > policy.maxSampling
  )
    throw new InvalidRequestError(
      `Your organization limits live map sampling to ${Math.round(policy.maxSampling * 100)}%.`,
    );
}

/**
 * A project has at most TOPICS_MAX_RULES Topics rules. Postgres has no
 * constraint for this, so writers hold this per-project lock while they count
 * rules; otherwise two concurrent creates could exceed the limit.
 */
async function lockProjectTopicRule(
  tx: Prisma.TransactionClient,
  projectId: string,
) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`topics-rule:${projectId}`}, 0))`;
}

export type TopicRuleInput = Omit<
  TopicRule,
  "id" | "name" | "updatedAt" | "sampling" | "filter"
> &
  Partial<Pick<TopicRule, "name" | "sampling" | "filter">> & {
    id?: string;
    /** Match the last read inside the same transaction as the edit. */
    ifRevision?: string;
    /** The user saving the rule; recorded when it is created. */
    userId?: string | null;
    /** Setup's rule: updates the first rule if a concurrent save created it. */
    firstRule?: boolean;
  };

export async function saveTopicRule(input: TopicRuleInput): Promise<TopicRule> {
  const rule = await prisma.$transaction((tx) => writeTopicRule(tx, input));
  await invalidateProjectEvalConfigCaches(input.projectId);
  return rule;
}

/** Writes the project's rule inside the caller's transaction, under its lock. */
export async function writeTopicRule(
  tx: Prisma.TransactionClient,
  input: TopicRuleInput,
): Promise<TopicRule> {
  const facetIds = [...new Set(input.facetIds)];
  await lockProjectTopicRule(tx, input.projectId);
  const facetCount = await tx.evaluator.count({
    where: {
      projectId: input.projectId,
      type: "FACET",
      id: { in: facetIds },
    },
  });
  if (facetIds.length === 0 || facetCount !== facetIds.length)
    throw new InvalidRequestError("Select facets from this project.");
  const rules = await tx.evaluationRule.findMany({
    where: topicRuleWhere(input.projectId),
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      name: true,
      sampling: true,
      filter: true,
      updatedAt: true,
    },
  });
  const existing = input.id
    ? rules.find((rule) => rule.id === input.id)
    : (input.firstRule && rules[0]) || undefined;
  if (input.id && !existing)
    throw new LangfuseNotFoundError("Topic rule not found in this project.");
  if (
    input.ifRevision !== undefined &&
    existing?.updatedAt.toISOString() !== input.ifRevision
  )
    throw new LangfuseConflictError(
      "The map changed. Read it again before editing.",
    );
  if (!existing && rules.length >= TOPICS_MAX_RULES)
    throw new InvalidRequestError(
      `A project can have at most ${TOPICS_MAX_RULES} Topics rules.`,
    );
  const ruleId = existing?.id;
  const name = input.name?.trim() || existing?.name || DEFAULT_TOPIC_RULE_NAME;
  // Setup does not send sampling. New rules default to the organization's
  // maximum; existing rates remain stored and are capped at dispatch.
  const policy = await getProjectTopicsPolicy(input.projectId, tx);
  const config = topicRuleSettingsSchema.parse({
    ...input,
    sampling:
      input.sampling ??
      (existing
        ? Number(existing.sampling)
        : (policy.maxSampling ?? undefined)),
    filter: input.filter ?? existing?.filter ?? [],
  });
  // An existing map can always be paused, even if it now needs a filter.
  if (
    input.ifRevision === undefined ||
    input.enabled !== false ||
    input.filter !== undefined ||
    input.sampling !== undefined
  )
    validateTopicRulePolicy(policy, {
      filter: config.filter,
      sampling: input.sampling,
    });
  const data = {
    name,
    filter: JSON.parse(JSON.stringify(config.filter)) as Prisma.InputJsonValue,
    sampling: config.sampling,
    delay: 0,
    targetObject: EvalTargetObject.TRACE_TRANSCRIPT,
    timeScope: ["NEW"],
  };
  const assignments = facetIds.map((evaluatorId) => ({
    projectId: input.projectId,
    evaluatorId,
  }));
  const row = ruleId
    ? await tx.evaluationRule.update({
        where: { ...topicRuleWhere(input.projectId), id: ruleId },
        data: {
          ...data,
          // A second edit within the same millisecond must get a new revision.
          updatedAt: new Date(
            Math.max(Date.now(), existing.updatedAt.getTime() + 1),
          ),
          // Unversioned saves may carry a stale status from a full rule read.
          ...(input.ifRevision !== undefined && input.enabled !== undefined
            ? {
                status: input.enabled
                  ? JobConfigState.ACTIVE
                  : JobConfigState.INACTIVE,
              }
            : {}),
          assignments: { deleteMany: {}, create: assignments },
        },
        include: { assignments: true },
      })
    : await tx.evaluationRule.create({
        data: {
          ...data,
          status: input.enabled === false ? "INACTIVE" : "ACTIVE",
          projectId: input.projectId,
          createdByUserId: input.userId ?? null,
          assignments: { create: assignments },
        },
        include: { assignments: true },
      });
  return topicRule(row);
}

function runResult(
  row: RunRow,
  definitions: Map<string, TopicDefinition>,
): TopicRun {
  return {
    id: row.id,
    projectId: row.projectId,
    facetId: row.facetId,
    facetVersion: row.facetVersion,
    status: row.status as TopicRun["status"],
    createdAt: row.createdAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
    startedAt: row.startedAt?.toISOString() ?? null,
    config: row.config as Record<string, unknown>,
    error: row.error,
    ruleId: row.ruleId,
    batchActionId: row.batchActionId,
    topics: servedDefinitions(row, definitions),
  };
}

/** A run's definitions; a missing one is reported and fails the read, so no caller caches or classifies against a partial map. */
function servedDefinitions(
  row: RunRow,
  definitions: Map<string, TopicDefinition>,
): TopicDefinition[] {
  const missing = row.topicVersionIds.filter(
    (id) => definitions.get(id)?.projectId !== row.projectId,
  );
  if (missing.length > 0) {
    recordIncrement("langfuse.topics.definitions_missing", missing.length);
    logger.error("Topics run references definitions that cannot be read", {
      projectId: row.projectId,
      runId: row.id,
      status: row.status,
      missingTopicVersionIds: missing,
      expected: row.topicVersionIds.length,
    });
    throw new Error("Topic run references a missing definition.");
  }
  return row.topicVersionIds.map((id) => definitions.get(id)!);
}

async function hydrateRuns(
  projectId: string,
  rows: RunRow[],
): Promise<TopicRun[]> {
  const ids = rows.flatMap((row) => row.topicVersionIds);
  if (ids.length === 0) return rows.map((row) => runResult(row, new Map()));
  const definitions = new Map(
    (await getTopicDefinitions(projectId, ids, definitionTimeRange(rows))).map(
      (topic) => [topic.topicVersionId, topic],
    ),
  );
  return rows.map((row) => runResult(row, definitions));
}

// Definitions are written when their run completes, inside the run's stored range.
function definitionTimeRange(rows: RunRow[]) {
  const ranges = rows
    .filter((row) => row.topicVersionIds.length > 0)
    .map((row) =>
      topicTimeRangeSchema.parse(
        (row.config as Record<string, unknown>).definitionTimeRange,
      ),
    );
  return {
    from: new Date(Math.min(...ranges.map(({ from }) => from.getTime()))),
    to: new Date(Math.max(...ranges.map(({ to }) => to.getTime()))),
  };
}

export async function getTopicRun(
  projectId: string,
  id: string,
): Promise<TopicRun | null> {
  const row = await prisma.topicClusteringRun.findFirst({
    where: { projectId, id },
  });
  return row ? (await hydrateRuns(projectId, [row]))[0] : null;
}

export async function getTopicRuns(
  projectId: string,
  ids: string[],
): Promise<TopicRun[]> {
  if (ids.length === 0) return [];
  const rows = await prisma.topicClusteringRun.findMany({
    where: { projectId, id: { in: ids } },
  });
  return hydrateRuns(projectId, rows);
}

/** Runs without their topic definitions, for listings that show only topic counts. */
export async function getTopicRunRows(
  projectId: string,
  ids: string[],
): Promise<RunRow[]> {
  if (ids.length === 0) return [];
  return prisma.topicClusteringRun.findMany({
    where: { projectId, id: { in: ids } },
  });
}

// Higher facet versions win; a late-finishing older run cannot replace a newer map.
const servingMapOrder = [
  { facetVersion: "desc" },
  { createdAt: "desc" },
  { id: "desc" },
] satisfies Prisma.TopicClusteringRunOrderByWithRelationInput[];

/**
 * Each facet's serving map: the newest facet version wins, and within it a
 * rule's continuous map wins over every other run. One-off snapshots and runs
 * without an owner serve, newest first, only until such a map exists.
 */
async function findServingRuns(projectId: string, facetIds: string[]) {
  const runs = await Promise.all(
    [...new Set(facetIds)].map(async (facetId) => {
      // Analyses never serve. One row per query: a facet gains a completed run with every refit.
      return prisma.topicClusteringRun.findFirst({
        where: {
          projectId,
          facetId,
          status: "completed",
          config: { path: ["analysis"], equals: Prisma.DbNull },
        },
        orderBy: servingMapOrder,
      });
    }),
  );
  return runs.filter((run) => run !== null);
}

export async function getPublishedTopicRun(
  projectId: string,
  facetId: string,
): Promise<TopicRun | null> {
  const [row] = await findServingRuns(projectId, [facetId]);
  return row ? (await hydrateRuns(projectId, [row]))[0] : null;
}

type CurrentTopicMap = { ruleId: string | null; run: RunRow };

/**
 * Each rule's current map of the facets, as the Topics map picker shows them.
 * A facet no rule covers keeps its serving map, so Tracing still shows its topics.
 */
export async function getCurrentTopicMapRows(
  projectId: string,
  facetIds: string[],
): Promise<CurrentTopicMap[]> {
  if (facetIds.length === 0) return [];
  const [rules, serving] = await Promise.all([
    listTopicRules(projectId),
    findServingRuns(projectId, facetIds),
  ]);
  const maps = await Promise.all(
    [...new Set(facetIds)].flatMap(
      (facetId): Promise<CurrentTopicMap | null>[] => {
        const owners = rules.filter((rule) => rule.facetIds.includes(facetId));
        if (owners.length === 0) {
          const run = serving.find((item) => item.facetId === facetId);
          return [Promise.resolve(run ? { ruleId: null, run } : null)];
        }
        return owners.map(async (rule) => {
          const run = await getTopicRuleMapRow(projectId, rule.id, facetId);
          return run && { ruleId: rule.id, run };
        });
      },
    ),
  );
  const unique = new Map<string, CurrentTopicMap>();
  for (const map of maps) if (map) unique.set(map.run.id, map);
  return [...unique.values()];
}

/** Current map IDs of the facets; current results count only these runs' assignments. */
export async function getPublishedTopicRunIds(
  projectId: string,
  facetIds: string[],
): Promise<string[]> {
  return (await getCurrentTopicMapRows(projectId, facetIds)).map(
    ({ run }) => run.id,
  );
}

/** The current maps of `getCurrentTopicMapRows` with their topic names and ids. */
export async function getPublishedTopicMaps(
  projectId: string,
  facetIds: string[],
) {
  const current = await getCurrentTopicMapRows(projectId, facetIds);
  const unique = current.map(({ run }) => run);
  const ids = unique.flatMap((run) => run.topicVersionIds);
  // Only names and ids: these reads run on every tracing request with topics.
  const names = new Map(
    (ids.length > 0
      ? await getTopicNames(projectId, ids, definitionTimeRange(unique))
      : []
    ).map((topic) => [topic.topicVersionId, topic]),
  );
  return {
    runIds: unique.map(({ id }) => id),
    ruleIds: [
      ...new Set(current.flatMap(({ ruleId }) => (ruleId ? [ruleId] : []))),
    ],
    maps: current.map(({ ruleId, run }) => ({
      facetId: run.facetId,
      runId: run.id,
      ruleId,
      topics: run.topicVersionIds.flatMap((id) => names.get(id) ?? []),
    })),
  };
}

/** Every completed run of the rules, outside analyses: a pending or failed refit's assignments never show. */
export async function getCompletedTopicRuleRunIds(
  projectId: string,
  ruleIds: string[],
): Promise<string[]> {
  if (ruleIds.length === 0) return [];
  const runs = await prisma.topicClusteringRun.findMany({
    where: {
      projectId,
      ruleId: { in: ruleIds },
      status: "completed",
      config: { path: ["analysis"], equals: Prisma.DbNull },
    },
    select: { id: true },
  });
  return runs.map(({ id }) => id);
}

export async function createTopicRun(input: {
  id?: string;
  projectId: string;
  facetId: string;
  facetVersion: number;
  config: Record<string, unknown>;
  status?: "pending" | "skipped";
  ruleId?: string | null;
  batchActionId?: string | null;
}): Promise<TopicRun> {
  if (
    !(await getTopicFacetVersion(
      input.projectId,
      input.facetId,
      input.facetVersion,
    ))
  )
    throw new InvalidRequestError("Facet version not found in this project.");
  const data = {
    id: input.id,
    projectId: input.projectId,
    facetId: input.facetId,
    facetVersion: input.facetVersion,
    config: input.config as Prisma.InputJsonValue,
    status: input.status ?? "pending",
    ruleId: input.ruleId ?? null,
    batchActionId: input.batchActionId ?? null,
    finishedAt: input.status === "skipped" ? new Date() : null,
  };
  const row = input.ruleId
    ? await prisma.$transaction(async (tx) => {
        await lockProjectTopicRule(tx, input.projectId);
        const rule = await tx.evaluationRule.findFirst({
          where: { ...topicRuleWhere(input.projectId), id: input.ruleId! },
          select: { id: true },
        });
        if (!rule)
          throw new LangfuseNotFoundError(
            "Topic rule not found in this project.",
          );
        return tx.topicClusteringRun.create({ data });
      })
    : await prisma.topicClusteringRun.create({ data });
  return runResult(row, new Map());
}

/** The rule's published map row of a facet, without reading its topics. */
export async function getTopicRuleMapRow(
  projectId: string,
  ruleId: string,
  facetId: string,
) {
  return prisma.topicClusteringRun.findFirst({
    where: {
      projectId,
      facetId,
      status: "completed",
      ruleId,
    },
    orderBy: servingMapOrder,
  });
}

/** The rule's published map of a facet, at any facet version. */
export async function getTopicRuleMap(
  projectId: string,
  ruleId: string,
  facetId: string,
): Promise<TopicRun | null> {
  const row = await getTopicRuleMapRow(projectId, ruleId, facetId);
  return row ? (await hydrateRuns(projectId, [row]))[0] : null;
}

export async function saveTopicRun(run: TopicRun): Promise<TopicRun> {
  const stored = await prisma.topicClusteringRun.findFirst({
    where: { projectId: run.projectId, id: run.id },
  });
  if (!stored)
    throw new LangfuseNotFoundError("Run not found or facet version mismatch.");
  if (
    stored.facetId !== run.facetId ||
    stored.facetVersion !== run.facetVersion
  )
    throw new Error("Run not found or facet version mismatch.");
  if (stored.status === "completed" || stored.status === "skipped")
    return (await hydrateRuns(run.projectId, [stored]))[0];
  const topicVersionIds = run.topics.map((topic) => topic.topicVersionId);
  if (
    new Set(topicVersionIds).size !== topicVersionIds.length ||
    new Set(run.topics.map((topic) => topic.topicId)).size !== run.topics.length
  )
    throw new Error("Topic run contains duplicate definitions.");
  const definitionTimes = run.topics.map((topic) =>
    Date.parse(topic.createdAt),
  );
  const definitionTimeRange =
    definitionTimes.length > 0
      ? topicTimeRangeSchema.parse({
          from: new Date(Math.min(...definitionTimes)),
          to: new Date(Math.max(...definitionTimes) + 1),
        })
      : null;
  const config = { ...run.config };
  if (definitionTimeRange)
    config.definitionTimeRange = {
      from: definitionTimeRange.from.toISOString(),
      to: definitionTimeRange.to.toISOString(),
    };
  else delete config.definitionTimeRange;
  const saved = new Map(
    (definitionTimeRange
      ? await getTopicDefinitions(
          run.projectId,
          topicVersionIds,
          definitionTimeRange,
        )
      : []
    ).map((topic) => [topic.topicVersionId, topic]),
  );
  const missing: TopicDefinition[] = [];
  for (const topic of run.topics) {
    if (topic.projectId !== run.projectId)
      throw new Error("Invalid topic definition.");
    const existing = saved.get(topic.topicVersionId);
    if (existing) {
      if (definitionDifferences(existing, topic).length > 0)
        throw new Error("Topic definitions cannot change.");
    } else {
      if (topic.createdByRunId !== run.id)
        throw new Error("Topic run references a missing definition.");
      missing.push(topic);
    }
  }
  if (missing.length > 0) {
    // Definitions must be readable before Postgres can publish their membership.
    await writeTopicDefinitions(missing);
    const ids = missing.map((topic) => topic.topicVersionId);
    const inserted = await readUntilVisible(
      "definitions",
      { projectId: run.projectId, runId: run.id },
      () => getTopicDefinitions(run.projectId, ids, definitionTimeRange!),
      (rows) =>
        ids.every((id) => rows.some((row) => row.topicVersionId === id)),
    );
    for (const topic of inserted) saved.set(topic.topicVersionId, topic);
    const invisible = ids.filter((id) => !saved.has(id));
    if (invisible.length > 0)
      throw new TopicDefinitionReadbackError(
        `Topic definitions are not visible for ${invisible.length} of ${ids.length} new definitions.`,
      );
  }
  const row = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM topic_clustering_runs WHERE project_id = ${run.projectId} AND id = ${run.id} FOR UPDATE`;
    const existing = await tx.topicClusteringRun.findFirst({
      where: { projectId: run.projectId, id: run.id },
    });
    if (
      !existing ||
      existing.facetId !== run.facetId ||
      existing.facetVersion !== run.facetVersion
    )
      throw new Error("Run not found or facet version mismatch.");
    if (existing.status === "completed" || existing.status === "skipped")
      return existing;
    return tx.topicClusteringRun.update({
      where: { id: run.id, projectId: run.projectId },
      data: {
        topicVersionIds,
        status: run.status,
        config: config as Prisma.InputJsonValue,
        error: run.error,
        startedAt:
          existing.startedAt ??
          (run.startedAt ? new Date(run.startedAt) : null),
        finishedAt: run.finishedAt ? new Date(run.finishedAt) : null,
      },
    });
  });
  return row.topicVersionIds.every((id) => saved.has(id))
    ? runResult(row, saved)
    : (await hydrateRuns(run.projectId, [row]))[0];
}

/** New definitions did not become readable, so the run was not published. */
export class TopicDefinitionReadbackError extends Error {
  readonly name = "TopicDefinitionReadbackError";
}

/** Names what differs between a stored definition and its candidate, including metadata keys. */
function definitionDifferences(
  stored: TopicDefinition | undefined,
  candidate: TopicDefinition,
): string[] {
  if (!stored) return ["not readable"];
  const differs = (left: object, right: object, key: string) =>
    key in left !== key in right ||
    !isEqual(
      (left as Record<string, unknown>)[key],
      (right as Record<string, unknown>)[key],
    );
  const differences = sameTopicGeometry(stored, candidate) ? [] : ["geometry"];
  const fields = new Set([...Object.keys(stored), ...Object.keys(candidate)]);
  if (
    fields.delete("costDetails") &&
    !isEqual(
      stored.costDetails ?? {},
      normalizeTopicDefinitionCosts(candidate.costDetails),
    )
  )
    differences.push("costDetails");
  // Tree fields compare as written: "" and absent are top level, any non-parent is a leaf.
  if (
    fields.delete("parentTopicId") &&
    (stored.parentTopicId || "") !== (candidate.parentTopicId || "")
  )
    differences.push("parentTopicId");
  if (
    fields.delete("type") &&
    (stored.type === "parent") !== (candidate.type === "parent")
  )
    differences.push("type");
  for (const field of fields) {
    if (field === "centroid" || field === "radius" || field === "metadata")
      continue;
    if (differs(stored, candidate, field)) differences.push(field);
  }
  const keys = new Set([
    ...Object.keys(stored.metadata),
    ...Object.keys(candidate.metadata),
  ]);
  for (const key of keys)
    if (differs(stored.metadata, candidate.metadata, key))
      differences.push(`metadata.${key}`);
  return differences;
}

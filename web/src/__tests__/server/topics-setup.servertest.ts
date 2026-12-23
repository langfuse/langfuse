import { randomUUID } from "crypto";
import { DEFAULT_TOPIC_FACETS } from "@langfuse/shared/topics";
import { EvaluatorBlockReason, prisma } from "@langfuse/shared/src/db";
import { createOrgProjectAndApiKey, redis } from "@langfuse/shared/src/server";
import { LLMAdapter } from "@langfuse/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  generateTopicText: vi.fn(),
  generateTopicEmbeddings: vi.fn(),
}));
vi.mock("@langfuse/shared/src/server/topics/text", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  generateTopicText: mocks.generateTopicText,
}));
vi.mock(
  "@langfuse/shared/src/server/topics/embeddings",
  async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    generateTopicEmbeddings: mocks.generateTopicEmbeddings,
  }),
);

import {
  createTopicFacet,
  deleteTopicRule,
  getTopicsModels,
  listTopicRules,
  readTopicsModelSettings,
  reconcileTopicsConnectionsForProject,
  saveOrganizationTopicsSettings,
  saveTopicRule,
  saveTopicsSetup,
  setTopicRuleEnabled,
  setTopicsAutomaticProcessing,
  writeTopicSummaries,
} from "@langfuse/shared/topics/server";

const pause = {
  blockedAt: new Date(),
  blockReason: EvaluatorBlockReason.LLM_CONNECTION_AUTH_INVALID,
  blockMessage: "The provider rejected the API key.",
};
const clearedBlock = { blockedAt: null, blockReason: null, blockMessage: null };

/** A project with stored models; `stored` sets the automatic-processing state. */
async function topicsProject(
  stored: { enabled: boolean } & Partial<typeof pause> = { enabled: false },
) {
  const { projectId } = await createOrgProjectAndApiKey();
  const connection = await prisma.llmApiKeys.create({
    data: {
      projectId,
      provider: `openai-${randomUUID()}`,
      adapter: LLMAdapter.OpenAI,
      secretKey: "encrypted",
      displaySecretKey: "...key",
    },
  });
  const slot = (model: string) => ({ provider: connection.provider, model });
  await prisma.topicConfig.create({
    data: {
      projectId,
      ...stored,
      summaryLlmApiKeyId: connection.id,
      summaryModel: "gpt-6-luna",
      embeddingLlmApiKeyId: connection.id,
      embeddingModel: "text-embedding-3-small",
      embeddingDimensions: 1024,
      clusteringLlmApiKeyId: connection.id,
      clusteringModel: "gpt-5.6-terra",
    },
  });
  const setup = {
    summary: slot("gpt-6-luna"),
    embedding: slot("text-embedding-3-small"),
    embeddingDimensions: 1024,
    clustering: slot("gpt-5.6-terra"),
    facets: DEFAULT_TOPIC_FACETS.map((facet) => ({
      name: facet.name,
      enabled: true,
    })),
    filter: [],
    traceIdleMs: 600_000,
  };
  return { projectId, connection, setup };
}

const storedConfig = (projectId: string) =>
  prisma.topicConfig.findUniqueOrThrow({ where: { projectId } });

const modelsWork = () => {
  mocks.generateTopicText.mockImplementation(async ({ model }) => ({
    output:
      model.slot === "summary"
        ? { summary: "Account access", status: "applicable" }
        : { name: "Account access", description: "Sign-in questions" },
    usage: {},
  }));
  mocks.generateTopicEmbeddings.mockImplementation(
    async ({ summaries, dimensions }) => ({
      embeddings: summaries.map(() => Array(dimensions).fill(0.1)),
    }),
  );
};
const modelsFail = () => {
  mocks.generateTopicText.mockRejectedValue(new Error("Invalid API key."));
  mocks.generateTopicEmbeddings.mockRejectedValue(
    new Error("Invalid API key."),
  );
};

beforeEach(() => {
  mocks.generateTopicText.mockReset();
  mocks.generateTopicEmbeddings.mockReset();
});

it("creates a paused map and accepts only one concurrent edit of its revision", async () => {
  const { projectId } = await topicsProject({ enabled: true });
  const facet = await createTopicFacet({
    projectId,
    name: "Intent",
    description: "",
    prompt: "Identify the request.",
  });
  const rule = await saveTopicRule({
    projectId,
    facetIds: [facet.id],
    enabled: false,
  });
  expect(rule.enabled).toBe(false);
  const edits = await Promise.allSettled(
    ["First", "Second"].map((name) =>
      saveTopicRule({ ...rule, name, ifRevision: rule.updatedAt }),
    ),
  );
  expect(edits.filter((result) => result.status === "fulfilled")).toHaveLength(
    1,
  );
  expect(
    edits.find((result) => result.status === "rejected")?.reason,
  ).toMatchObject({ httpCode: 409 });
  expect(await listTopicRules(projectId)).toMatchObject([{ enabled: false }]);

  // A facet attachment can still hold the rule as it was before a resume.
  await setTopicRuleEnabled(projectId, rule.id, true);
  const saved = await saveTopicRule({ ...rule, name: "Renamed" });
  expect(saved.enabled).toBe(true);
});

describe("saveTopicsSetup", () => {
  it("pins managed models to the organization's keys even when a project shadows the provider", async () => {
    const { projectId, setup, connection } = await topicsProject();
    const { orgId } = await prisma.project.findUniqueOrThrow({
      where: { id: projectId },
    });
    const settings = {
      models: {
        ...setup,
        summary: { ...setup.summary, model: "managed-summary" },
      },
      maxSamplingRate: null,
    };
    modelsWork();
    await expect(
      saveOrganizationTopicsSettings(orgId, settings, null),
    ).rejects.toThrow(/organization connection/i);
    const key = await prisma.llmApiKeys.create({
      data: {
        organizationId: orgId,
        provider: connection.provider,
        adapter: connection.adapter,
        secretKey: "org-key",
        displaySecretKey: "...org",
      },
    });
    await saveOrganizationTopicsSettings(orgId, settings, null);
    await expect(saveTopicsSetup(projectId, setup)).rejects.toThrow(
      /managed by your organization/i,
    );
    await prisma.topicConfig.delete({ where: { projectId } });
    expect(await readTopicsModelSettings(projectId)).toMatchObject({
      managedByOrganization: true,
      enabled: null,
      summary: settings.models.summary,
    });
    await saveTopicsSetup(projectId, settings.models);
    await setTopicsAutomaticProcessing(projectId, { enabled: true });
    const resolved = await getTopicsModels(projectId);
    expect(resolved?.summary.connection.secretKey).toBe("org-key");
    expect(resolved?.enabled).toBe(true);
    await saveOrganizationTopicsSettings(
      orgId,
      {
        ...settings,
        models: {
          ...settings.models,
          summary: { ...setup.summary, model: "another-summary" },
        },
      },
      null,
    );
    expect((await getTopicsModels(projectId))?.summary.model).toBe(
      "another-summary",
    );
    await prisma.llmApiKeys.delete({ where: { id: key.id } });
    expect(await getTopicsModels(projectId)).toBeNull();
    expect(await readTopicsModelSettings(projectId)).toMatchObject({
      managedByOrganization: true,
      summary: null,
    });
  });

  it("keeps Topics on and records the organization's embedding model when a project moves", async () => {
    modelsWork();
    const { projectId, setup, connection } = await topicsProject({
      enabled: true,
    });
    const { orgId } = await createOrgProjectAndApiKey();
    const orgConnection = (provider: string) =>
      prisma.llmApiKeys.create({
        data: {
          organizationId: orgId,
          provider,
          adapter: connection.adapter,
          secretKey: "org-key",
          displaySecretKey: "...org",
        },
      });
    await orgConnection(connection.provider);
    const embeddingKey = await orgConnection("org-embeddings");
    const embedding = {
      provider: embeddingKey.provider,
      model: "text-embedding-3-large",
    };
    await saveOrganizationTopicsSettings(
      orgId,
      { models: { ...setup, embedding }, maxSamplingRate: null },
      null,
    );
    // The organization still manages models after its connection is deleted.
    await prisma.llmApiKeys.delete({ where: { id: embeddingKey.id } });

    await prisma.project.update({ where: { id: projectId }, data: { orgId } });
    await reconcileTopicsConnectionsForProject(projectId);

    expect(await storedConfig(projectId)).toMatchObject({
      enabled: true,
      ...clearedBlock,
      embeddingModel: embedding.model,
      embeddingLlmApiKeyId: null,
    });
  });

  it("changes the embedding model of a project with topics only once its map rebuild is confirmed", async () => {
    modelsWork();
    const { projectId, setup, connection } = await topicsProject({
      enabled: true,
    });
    const { orgId, name } = await prisma.project.findUniqueOrThrow({
      where: { id: projectId },
    });
    const now = new Date().toISOString();
    await writeTopicSummaries([
      {
        projectId,
        facetId: randomUUID(),
        facetVersion: 1,
        traceId: randomUUID(),
        sessionId: null,
        environment: "production",
        traceName: "assistant",
        unitStartTime: now,
        triggerType: "rule",
        ruleIds: [],
        executionId: null,
        state: "complete",
        summary: "Account access",
        embedding: Array(1024).fill(0.1),
        transcriptId: "test",
        transcriptVersion: "test",
        transcriptBytes: 0,
        summaryModel: "gpt-6-luna",
        embeddingModel: "text-embedding-3-small",
        providedUsageDetails: {},
        usageDetails: {},
        providedCostDetails: {},
        costDetails: {},
        createdAt: now,
        metadata: {},
      },
    ]);
    await prisma.llmApiKeys.create({
      data: {
        organizationId: orgId,
        provider: connection.provider,
        adapter: connection.adapter,
        secretKey: "org-key",
        displaySecretKey: "...org",
      },
    });
    const embedding = { ...setup.embedding, model: "text-embedding-3-large" };
    const settings = {
      models: { ...setup, embedding },
      maxSamplingRate: null,
    };

    expect(await saveOrganizationTopicsSettings(orgId, settings, null)).toEqual(
      { saved: false, projectsToRebuild: [name] },
    );
    expect((await getTopicsModels(projectId))?.embedding.model).toBe(
      setup.embedding.model,
    );

    await saveOrganizationTopicsSettings(orgId, settings, null, {
      rebuildMaps: true,
    });
    expect(await getTopicsModels(projectId)).toMatchObject({
      enabled: true,
      embedding: { model: embedding.model },
    });
    // The project now records the new model, so later saves need no confirmation.
    expect(
      await saveOrganizationTopicsSettings(
        orgId,
        { ...settings, maxSamplingRate: 0.5 },
        null,
      ),
    ).toEqual({ saved: true, projectsToRebuild: [] });
  });

  it("starts with automatic processing off on the first save", async () => {
    const { projectId, setup } = await topicsProject();
    await prisma.topicConfig.delete({ where: { projectId } });
    modelsWork();

    await saveTopicsSetup(projectId, setup);

    expect(await storedConfig(projectId)).toMatchObject({
      enabled: false,
      ...clearedBlock,
    });
  });

  it("keeps automatic processing on without testing unchanged models", async () => {
    modelsFail();
    const { projectId, setup } = await topicsProject({ enabled: true });

    await saveTopicsSetup(projectId, setup);

    expect(mocks.generateTopicText).not.toHaveBeenCalled();
    expect(mocks.generateTopicEmbeddings).not.toHaveBeenCalled();
    expect(await storedConfig(projectId)).toMatchObject({ enabled: true });
  });

  it("keeps a pause and its reason without testing unchanged models", async () => {
    modelsFail();
    const { projectId, setup } = await topicsProject({
      enabled: false,
      ...pause,
    });

    await saveTopicsSetup(projectId, setup);

    expect(mocks.generateTopicText).not.toHaveBeenCalled();
    expect(mocks.generateTopicEmbeddings).not.toHaveBeenCalled();
    expect(await storedConfig(projectId)).toMatchObject({
      enabled: false,
      blockReason: pause.blockReason,
      blockMessage: pause.blockMessage,
    });
  });

  it("keeps the stored models of empty slots while off", async () => {
    const { projectId, setup } = await topicsProject({
      enabled: false,
      ...pause,
    });

    await saveTopicsSetup(projectId, {
      ...setup,
      summary: null,
      embedding: null,
      embeddingDimensions: 512,
      clustering: null,
    });

    expect(await storedConfig(projectId)).toMatchObject({
      summaryModel: "gpt-6-luna",
      embeddingModel: "text-embedding-3-small",
      embeddingDimensions: 1024,
      clusteringModel: "gpt-5.6-terra",
    });
  });

  it("tests only the changed models while off", async () => {
    mocks.generateTopicText.mockRejectedValue(new Error("Unknown model."));
    const { projectId, setup } = await topicsProject();

    await expect(
      saveTopicsSetup(projectId, {
        ...setup,
        clustering: { ...setup.clustering, model: "gpt-unknown" },
      }),
    ).rejects.toThrow("Unknown model.");
    expect(mocks.generateTopicText).toHaveBeenCalledOnce();
    expect(mocks.generateTopicEmbeddings).not.toHaveBeenCalled();
  });

  it("keeps the rule's sampling rate", async () => {
    const { projectId, setup } = await topicsProject();
    const saved = await saveTopicsSetup(projectId, setup);
    const ruleId = saved?.id;
    await setTopicsAutomaticProcessing(projectId, {
      enabled: false,
      ruleId,
      sampling: 0.25,
    });

    await saveTopicsSetup(projectId, { ...setup, ruleId });

    const [rule] = await listTopicRules(projectId);
    expect(rule?.sampling).toBe(0.25);
  });

  it("leaves every rule alone on a settings-only save with several rules", async () => {
    const { projectId, setup } = await twoRuleProject();
    const before = await listTopicRules(projectId);
    const settingsOnly = { ...setup, facets: undefined, filter: undefined };

    await expect(saveTopicsSetup(projectId, settingsOnly)).resolves.toBeNull();

    expect(await listTopicRules(projectId)).toEqual(before);
  });

  it("adds a rule when setup runs again on a project with rules", async () => {
    const { projectId, setup } = await twoRuleProject();

    const created = await saveTopicsSetup(projectId, {
      ...setup,
      name: "Billing",
    });

    const rules = await listTopicRules(projectId);
    expect(rules).toHaveLength(3);
    expect(rules.find((rule) => rule.id === created?.id)?.name).toBe("Billing");
  });
});

/** A saved setup plus a second, filtered rule with a lower sample rate. */
async function twoRuleProject() {
  const project = await topicsProject();
  const first = await saveTopicsSetup(project.projectId, project.setup);
  await saveTopicRule({
    projectId: project.projectId,
    name: "Support",
    filter: [
      {
        column: "environment",
        type: "stringOptions",
        operator: "any of",
        value: ["production"],
      },
    ],
    facetIds: first?.facetIds.slice(0, 1) ?? [],
    sampling: 0.5,
  });
  return project;
}

describe("saveTopicsSetup filter", () => {
  it("keeps the rule's filter when a save omits it, as Configure Topics does", async () => {
    const { projectId, setup } = await topicsProject();
    const filter = [
      {
        column: "traceName",
        type: "stringOptions" as const,
        operator: "any of" as const,
        value: ["rag.answer"],
      },
    ];
    const saved = await saveTopicsSetup(projectId, { ...setup, filter });

    await saveTopicsSetup(projectId, {
      ...setup,
      filter: undefined,
      ruleId: saved?.id,
    });

    const [rule] = await listTopicRules(projectId);
    expect(rule?.filter).toEqual(filter);
  });
});

describe("setTopicsAutomaticProcessing", () => {
  it("tests the models, clears the pause and saves sampling when turned on", async () => {
    const { projectId, setup } = await topicsProject({
      enabled: false,
      ...pause,
    });
    await saveTopicsSetup(projectId, setup);
    modelsWork();
    const cacheKey = `langfuse:topics:processing-active:${projectId}`;
    await redis?.set(cacheKey, "0");

    const ruleId = (await listTopicRules(projectId))[0]?.id;
    const { ruleBefore, ruleAfter } = await setTopicsAutomaticProcessing(
      projectId,
      { enabled: true, ruleId, sampling: 0.5 },
    );

    expect(mocks.generateTopicText).toHaveBeenCalledTimes(2);
    expect(mocks.generateTopicEmbeddings).toHaveBeenCalledOnce();
    expect(await storedConfig(projectId)).toMatchObject({
      enabled: true,
      ...clearedBlock,
    });
    expect([ruleBefore?.sampling, ruleAfter?.sampling]).toEqual([1, 0.5]);
    expect(await redis?.get(cacheKey)).toBeNull();
  });

  it("stays paused when a model test fails", async () => {
    const { projectId, setup } = await topicsProject({
      enabled: false,
      ...pause,
    });
    await saveTopicsSetup(projectId, setup);
    modelsFail();

    await expect(
      setTopicsAutomaticProcessing(projectId, { enabled: true }),
    ).rejects.toThrow("Invalid API key.");
    expect(await storedConfig(projectId)).toMatchObject({
      enabled: false,
      blockReason: pause.blockReason,
    });
  });

  it("refuses to turn on after a connection was deleted while off", async () => {
    modelsWork();
    const { projectId, connection, setup } = await topicsProject();
    await saveTopicsSetup(projectId, setup);
    await prisma.llmApiKeys.delete({ where: { id: connection.id } });

    await expect(
      setTopicsAutomaticProcessing(projectId, { enabled: true }),
    ).rejects.toThrow("before turning on automatic processing");
    expect(await storedConfig(projectId)).toMatchObject({
      enabled: false,
      ...clearedBlock,
    });
  });

  it("dismisses the notice without lifting a provider block or bypassing the next model test", async () => {
    modelsFail();
    const { projectId, setup } = await topicsProject({
      enabled: false,
      ...pause,
    });
    await saveTopicsSetup(projectId, setup);

    await setTopicsAutomaticProcessing(projectId, { enabled: false });

    expect(mocks.generateTopicText).not.toHaveBeenCalled();
    expect(await storedConfig(projectId)).toMatchObject({
      enabled: false,
      ...pause,
      blockMessage: null,
    });
    await expect(
      setTopicsAutomaticProcessing(projectId, { enabled: true }),
    ).rejects.toThrow("Invalid API key.");
  });

  it("writes sampling only to the named rule", async () => {
    const { projectId } = await twoRuleProject();
    const before = await listTopicRules(projectId);

    await expect(
      setTopicsAutomaticProcessing(projectId, {
        enabled: false,
        sampling: 0.1,
      }),
    ).rejects.toThrow("Choose the Topics rule");
    await setTopicsAutomaticProcessing(projectId, { enabled: false });
    expect(await listTopicRules(projectId)).toEqual(before);

    await setTopicsAutomaticProcessing(projectId, {
      enabled: false,
      ruleId: before[1]?.id,
      sampling: 0.1,
    });
    expect(
      (await listTopicRules(projectId)).map((rule) => rule.sampling),
    ).toEqual([before[0]?.sampling, 0.1]);
  });

  it("refuses before the setup was saved", async () => {
    const { projectId } = await topicsProject();
    await prisma.topicConfig.delete({ where: { projectId } });

    await expect(
      setTopicsAutomaticProcessing(projectId, { enabled: true }),
    ).rejects.toThrow("Save the Topics setup");
  });

  it("turns on after the project's last map was deleted", async () => {
    const { projectId, setup } = await topicsProject();
    const saved = await saveTopicsSetup(projectId, setup);
    await deleteTopicRule(projectId, saved!.id);
    modelsWork();

    await setTopicsAutomaticProcessing(projectId, { enabled: true });

    expect(await storedConfig(projectId)).toMatchObject({
      enabled: true,
      ...clearedBlock,
    });
  });
});

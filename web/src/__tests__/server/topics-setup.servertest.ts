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
vi.mock("@langfuse/shared/src/server/topics/text", () => ({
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
  listTopicRules,
  saveTopicRule,
  saveTopicsSetup,
  setTopicRuleEnabled,
  setTopicsAutomaticProcessing,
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

describe("saveTopicsSetup", () => {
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

  it("turns off and clears a pause without testing the models", async () => {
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
      ...clearedBlock,
    });
  });

  it("pauses every active rule only when pauseRules is requested, blocks enabling rules while off, and leaves them paused on turn-on", async () => {
    modelsWork();
    const { projectId } = await twoRuleProject();
    await setTopicsAutomaticProcessing(projectId, { enabled: true });
    const [firstRule] = await listTopicRules(projectId);
    expect(
      (await listTopicRules(projectId)).map((rule) => rule.enabled),
    ).toEqual([true, true]);

    const keepRules = await setTopicsAutomaticProcessing(projectId, {
      enabled: false,
    });
    expect(keepRules.pausedRules).toEqual([]);
    expect(
      (await listTopicRules(projectId)).map((rule) => rule.enabled),
    ).toEqual([true, true]);

    await setTopicsAutomaticProcessing(projectId, { enabled: true });

    const processingCacheKey = `langfuse:topics:processing-active:${projectId}`;
    const evalCacheKey = `langfuse:eval:no-trace-transcript-rules:${projectId}`;
    await redis?.set(processingCacheKey, "1");
    await redis?.set(evalCacheKey, "1");

    const disabled = await setTopicsAutomaticProcessing(projectId, {
      enabled: false,
      pauseRules: true,
    });

    expect(await storedConfig(projectId)).toMatchObject({
      enabled: false,
      ...clearedBlock,
    });
    expect(
      (await listTopicRules(projectId)).map((rule) => rule.enabled),
    ).toEqual([false, false]);
    expect(disabled.pausedRules).toHaveLength(2);
    expect(
      disabled.pausedRules.every(
        ({ before, after }) => before.enabled && !after.enabled,
      ),
    ).toBe(true);
    expect(await redis?.get(processingCacheKey)).toBeNull();
    expect(await redis?.get(evalCacheKey)).toBeNull();

    await expect(
      setTopicRuleEnabled(projectId, firstRule!.id, true),
    ).rejects.toThrow(
      "Turn Topics processing on in Settings before enabling a rule.",
    );
    await expect(
      saveTopicRule({
        projectId,
        id: firstRule!.id,
        name: "Should not persist",
        facetIds: firstRule!.facetIds,
        sampling: 0.25,
        enabled: true,
      }),
    ).rejects.toThrow(
      "Turn Topics processing on in Settings before enabling a rule.",
    );
    expect(await listTopicRules(projectId)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: firstRule!.id,
          name: firstRule!.name,
          sampling: firstRule!.sampling,
          enabled: false,
        }),
      ]),
    );
    expect(
      (await listTopicRules(projectId)).map((rule) => rule.enabled),
    ).toEqual([false, false]);

    const enabledResult = await setTopicsAutomaticProcessing(projectId, {
      enabled: true,
    });

    expect(await storedConfig(projectId)).toMatchObject({
      enabled: true,
      ...clearedBlock,
    });
    expect(
      (await listTopicRules(projectId)).map((rule) => rule.enabled),
    ).toEqual([false, false]);
    expect(enabledResult.pausedRules).toEqual([]);

    await setTopicRuleEnabled(projectId, firstRule!.id, true);
    expect(
      (await listTopicRules(projectId)).map((rule) => rule.enabled),
    ).toEqual([true, false]);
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
    expect(
      (await listTopicRules(projectId)).map((rule) => rule.sampling),
    ).toEqual(before.map((rule) => rule.sampling));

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

    await expect(
      setTopicsAutomaticProcessing(projectId, { enabled: true }),
    ).rejects.toThrow("Save the Topics setup");
  });
});

import { logger, PromptService, redis } from "@langfuse/shared/src/server";
import { removeLabelsFromPreviousPromptVersions } from "@/src/features/prompts/server/utils/updatePromptLabels";
import {
  InvalidRequestError,
  LangfuseNotFoundError,
  PROMPT_LABELS_MAX_COUNT,
  PROMPT_LABELS_MAX_COUNT_ERROR,
} from "@langfuse/shared";
import { prisma, Prisma } from "@langfuse/shared/src/db";
import { promptChangeEventSourcing } from "@/src/features/prompts/server/promptChangeEventSourcing";

export type UpdatePromptParams = {
  promptName: string;
  projectId: string;
  promptVersion: number;
  newLabels: string[];
  /** Labels to remove from this version only. Applied after newLabels. */
  removeLabels?: string[];
  user?: { id: string; name: string | null; email: string | null };
};

export const updatePrompt = async (params: UpdatePromptParams) => {
  const {
    promptName,
    projectId,
    promptVersion,
    newLabels,
    removeLabels = [],
    user,
  } = params;

  logger.info(
    `Updating prompt ${promptName} in project ${projectId} version ${promptVersion}: adding ${newLabels.length} labels, removing ${removeLabels.length} labels`,
  );
  const promptService = new PromptService(prisma, redis);
  const touchedPromptIds: string[] = [];

  const result = await prisma.$transaction(async (tx) => {
    const prompt = (
      await tx.$queryRaw<
        Array<{
          id: string;
          name: string;
          version: number;
          labels: string[];
        }>
      >`
        SELECT
          *
        FROM
          prompts
        WHERE
          project_id = ${projectId}
          AND name = ${promptName}
          AND version = ${promptVersion} 
        FOR UPDATE -- Important! This will lock the row for concurrent updates
      `
    )[0];

    if (!prompt) {
      throw new LangfuseNotFoundError(`Prompt not found: ${promptName}`);
    }

    touchedPromptIds.push(prompt.id);

    // newLabels are additive; only labels listed in removeLabels are dropped.
    const newLabelsSet = new Set([...prompt.labels, ...newLabels]);
    for (const label of removeLabels) {
      newLabelsSet.delete(label);
    }
    // A version stored above the limit may shrink, but not grow.
    if (
      newLabelsSet.size > PROMPT_LABELS_MAX_COUNT &&
      newLabelsSet.size > prompt.labels.length
    ) {
      throw new InvalidRequestError(PROMPT_LABELS_MAX_COUNT_ERROR);
    }
    const removedLabels = [];

    for (const oldLabel of prompt.labels) {
      if (!newLabelsSet.has(oldLabel)) {
        removedLabels.push(oldLabel);
      }
    }

    if (removedLabels.length > 0) {
      const dependents = await tx.$queryRaw<
        {
          parent_name: string;
          parent_version: number;
          child_version: number;
          child_label: string;
        }[]
      >`
          SELECT
            p."name" AS "parent_name",
            p."version" AS "parent_version",
            pd."child_version" AS "child_version",
            pd."child_label" AS "child_label"
          FROM
            prompt_dependencies pd
            INNER JOIN prompts p ON p.id = pd.parent_id
          WHERE
            p.project_id = ${projectId}
            AND pd.project_id = ${projectId}
            AND pd.child_name = ${promptName}
            AND pd."child_label" IS NOT NULL AND pd."child_label" IN (${Prisma.join(removedLabels)})
        `;

      if (dependents.length > 0) {
        const dependencyMessages = dependents
          .map(
            (d) =>
              `${d.parent_name} v${d.parent_version} depends on ${promptName} ${d.child_version ? `v${d.child_version}` : d.child_label}`,
          )
          .join("\n");

        throw new InvalidRequestError(
          `Other prompts are depending on the prompt label you are trying to remove:\n\n${dependencyMessages}\n\nPlease delete the dependent prompts first.`,
        );
      }
    }

    logger.info(
      `Setting labels for prompt: ${prompt.id}, ${prompt.name}, ${prompt.version}, countBefore: ${prompt.labels.length}, countAfter: ${newLabelsSet.size}`,
    );

    const { touchedPromptIds: labelsTouchedPromptIds, updates: labelUpdates } =
      await removeLabelsFromPreviousPromptVersions({
        prisma: tx,
        projectId,
        promptName,
        labelsToRemove: [...new Set(newLabels)],
      });

    touchedPromptIds.push(...labelsTouchedPromptIds);

    const result = await Promise.all([
      // Remove labels from other prompts
      ...labelUpdates,
      // Update prompt
      tx.prompt.update({
        where: {
          id: prompt.id,
          projectId,
        },
        data: {
          labels: {
            set: Array.from(newLabelsSet),
          },
        },
      }),
    ]);

    return result[result.length - 1];
  });

  await promptService.invalidateCache({ projectId });

  // For updates, we need the before state, but we don't have it easily accessible here
  // This updatePrompt function only handles label updates, so the main content doesn't change
  // We'll pass undefined for now since label changes don't need before state for webhooks

  const updatedPrompts = await prisma.prompt.findMany({
    where: {
      id: { in: touchedPromptIds },
      projectId,
    },
  });

  logger.info(
    `Triggering webhook for ${updatedPrompts.length} prompts of project ${projectId}, touchedPromptIds: ${JSON.stringify(touchedPromptIds)}`,
  );

  await Promise.all(
    updatedPrompts.map(async (prompt) =>
      promptChangeEventSourcing(
        await promptService.resolvePrompt(prompt),
        "updated",
        user,
      ),
    ),
  );

  return result;
};

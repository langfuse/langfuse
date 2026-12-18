import type { Prompt } from "@prisma/client";
import { LangfuseConflictError } from "../errors/ConflictError";
import { InternalServerError } from "../errors/InternalServerError";
import type { ParsedPromptDependencyTag } from "../features/prompts/parsePromptDependencyTags";

export const MAX_PROMPT_NESTING_DEPTH = 5;
// A dependency tag repeated N times expands to N copies of the child.
export const MAX_RESOLVED_PROMPT_LENGTH = 10_000_000;

// Both the inline path and the worker use this entry point. Structured cloning
// drops custom Error prototypes, so return expected conflicts as data.
export default function expandPromptGraph(input: LoadedPromptGraph) {
  try {
    return resolveGraph(input);
  } catch (error) {
    if (error instanceof LangfuseConflictError) {
      return { conflict: error.message };
    }
    throw error;
  }
}

export function getDependencyFetchKey(dep: ParsedPromptDependencyTag) {
  return `${dep.name}|${dep.type}|${dep.type === "version" ? dep.version : dep.label}`;
}

function resolveGraph({
  parentPrompt,
  promptsByFetchKey,
  tagsByPromptId,
}: LoadedPromptGraph) {
  const graph: PromptGraph = {
    root: {
      name: parentPrompt.name,
      version: parentPrompt.version,
      id: parentPrompt.id,
    },
    dependencies: {},
  };
  const seen = new Set<string>();

  const resolve = (
    currentPrompt: PartialPrompt,
    level: number,
  ): PartialPrompt["prompt"] => {
    if (level >= MAX_PROMPT_NESTING_DEPTH) {
      throw new LangfuseConflictError(
        `Maximum nesting depth exceeded (${MAX_PROMPT_NESTING_DEPTH})`,
      );
    }

    // The root cannot reference a different version of itself either.
    if (
      seen.has(currentPrompt.id) ||
      (currentPrompt.name === parentPrompt.name &&
        currentPrompt.id !== parentPrompt.id)
    ) {
      throw new LangfuseConflictError(
        `Circular dependency detected involving prompt '${currentPrompt.name}' version ${currentPrompt.version}`,
      );
    }

    const promptDependencies = tagsByPromptId.get(currentPrompt.id);
    if (!promptDependencies) {
      throw new InternalServerError(
        `Prompt dependencies were not loaded for prompt '${currentPrompt.name}' version ${currentPrompt.version}`,
      );
    }
    if (promptDependencies.length === 0) return currentPrompt.prompt;

    seen.add(currentPrompt.id);

    // A prompt shared by several parents is resolved once per path; its
    // edges are recorded on the first visit only.
    const recordEdges = graph.dependencies[currentPrompt.id] === undefined;
    const edges = graph.dependencies[currentPrompt.id] ?? [];
    graph.dependencies[currentPrompt.id] = edges;

    let resolvedPrompt = JSON.stringify(currentPrompt.prompt);

    for (const dep of promptDependencies) {
      const depPrompt = promptsByFetchKey.get(getDependencyFetchKey(dep));
      const logName = `${dep.name} - ${dep.type} ${dep.type === "version" ? dep.version : dep.label}`;

      if (!depPrompt)
        throw new LangfuseConflictError(
          `Prompt dependency not found: ${logName}`,
        );
      if (depPrompt.type !== "text")
        throw new LangfuseConflictError(
          `Prompt dependency is not a text prompt: ${logName}`,
        );

      if (recordEdges) {
        edges.push({
          id: depPrompt.id,
          name: depPrompt.name,
          version: depPrompt.version,
        });
      }

      const resolvedDepPrompt = resolve(depPrompt, level + 1);
      const versionPattern = `@@@langfusePrompt:name=${escapeRegex(depPrompt.name)}\\|version=${escapeRegex(depPrompt.version)}@@@`;
      const labelPatterns = depPrompt.labels.map(
        (label) =>
          `@@@langfusePrompt:name=${escapeRegex(depPrompt.name)}\\|label=${escapeRegex(label)}@@@`,
      );
      const combinedPattern = [versionPattern, ...labelPatterns].join("|");
      const regex = new RegExp(combinedPattern, "g");

      // Keep JSON escaping but drop the enclosing quotes. Replacement strings
      // need doubled dollar signs to preserve literal $1, $&, etc.
      const replaceValue = JSON.stringify(resolvedDepPrompt)
        .slice(1, -1)
        .replace(/\$/g, "$$$$");

      const occurrences = resolvedPrompt.match(regex)?.length ?? 0;
      if (
        resolvedPrompt.length + occurrences * replaceValue.length >
        MAX_RESOLVED_PROMPT_LENGTH
      ) {
        throw new LangfuseConflictError(
          `Resolved prompt exceeds maximum size (${MAX_RESOLVED_PROMPT_LENGTH} characters)`,
        );
      }

      resolvedPrompt = resolvedPrompt.replace(regex, replaceValue);
    }

    seen.delete(currentPrompt.id);
    return JSON.parse(resolvedPrompt);
  };

  const resolvedPrompt = resolve(parentPrompt, 0);
  const hasDependencies = graph.dependencies[parentPrompt.id] !== undefined;
  return {
    graph: hasDependencies ? graph : null,
    resolvedPrompt,
    resolvedLength: hasDependencies
      ? JSON.stringify(resolvedPrompt).length
      : null,
  };
}

function escapeRegex(str: string | number) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export type PartialPrompt = Pick<
  Prompt,
  "id" | "prompt" | "name" | "version" | "labels"
>;

export type PromptReference = Pick<Prompt, "id" | "version" | "name">;

export type PromptGraph = {
  root: PromptReference;
  dependencies: Record<string, PromptReference[]>;
};

export type DependencyPrompt = PartialPrompt & Pick<Prompt, "type">;

export type LoadedPromptGraph = {
  parentPrompt: PartialPrompt;
  promptsByFetchKey: Map<string, DependencyPrompt | null>;
  tagsByPromptId: Map<string, ParsedPromptDependencyTag[]>;
};

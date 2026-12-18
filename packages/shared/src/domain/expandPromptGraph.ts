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

      resolvedPrompt = substituteDependency(
        resolvedPrompt,
        depPrompt,
        resolve(depPrompt, level + 1),
      );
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

function substituteDependency(
  source: string,
  dependency: DependencyPrompt,
  value: Prompt["prompt"],
) {
  const prefix = `@@@langfusePrompt:name=${dependency.name}|`;
  const selectors = [
    `version=${dependency.version}@@@`,
    ...dependency.labels.map((label) => `label=${label}@@@`),
  ];
  // Match the version and its label aliases in one pass over the source. A
  // replacement must not be scanned again for another alias of this dependency.
  const parts: string[] = [];
  let start = 0;
  let index = source.indexOf(prefix);
  while (index !== -1) {
    const offset = index + prefix.length;
    const selector = selectors.find((tag) => source.startsWith(tag, offset));
    if (selector) {
      parts.push(source.slice(start, index));
      start = offset + selector.length;
    }
    index = source.indexOf(prefix, selector ? start : index + 1);
  }

  // Preserve the size guard's conservative accounting, including escaped
  // dollar signs. The join itself inserts literal text without $ substitutions.
  const replacement = JSON.stringify(value).slice(1, -1);
  const escapedLength = replacement.replace(/\$/g, "$$$$").length;
  if (
    source.length + parts.length * escapedLength >
    MAX_RESOLVED_PROMPT_LENGTH
  ) {
    throw new LangfuseConflictError(
      `Resolved prompt exceeds maximum size (${MAX_RESOLVED_PROMPT_LENGTH} characters)`,
    );
  }
  if (parts.length === 0) return source;
  parts.push(source.slice(start));
  return parts.join(replacement);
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

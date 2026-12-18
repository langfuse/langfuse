import { Redis, Cluster } from "ioredis";
import { createHash, randomBytes } from "crypto";
import { env } from "../../../env";
import { logger } from "../../logger";
import {
  addTagsToCurrentSpan,
  recordDistribution,
} from "../../instrumentation";
import { escapeRegex } from "./utils";
import { LangfuseConflictError } from "../../../errors/ConflictError";
import { InternalServerError } from "../../../errors/InternalServerError";
import { type Prisma, type PrismaClient, type Prompt } from "../../../db";
import {
  PromptGraph,
  PromptParams,
  PartialPrompt,
  ResolvedPromptGraph,
  PromptServiceMetrics,
  PromptResult,
} from "./types";

import {
  type ParsedPromptDependencyTag,
  PromptDependencyRegex,
} from "../../../features/prompts/parsePromptDependencyTags";

export const MAX_PROMPT_NESTING_DEPTH = 5;
// Measured on the JSON-serialized prompt. A dependency tag repeated N times
// expands to N copies of the child, so this bounds the resolved output.
export const MAX_RESOLVED_PROMPT_LENGTH = 10_000_000;
// Keeps bind parameters per query far below the Postgres limit of 32767.
const MAX_ROWS_PER_QUERY = 1000;
type PrismaClientOrTransaction = PrismaClient | Prisma.TransactionClient;

export class PromptService {
  private cacheEnabled: boolean;
  private ttlSeconds: number;

  // Epoch keys live much longer than cache entries. 7 days gives inactive
  // projects plenty of time while still cleaning up eventually.
  private epochTtlSeconds = 7 * 24 * 60 * 60;

  constructor(
    private prisma: PrismaClientOrTransaction,
    private redis: Redis | Cluster | null,

    private metricIncrementer?: // used for otel metrics

    (name: string, value?: number) => void,
    cacheEnabled?: boolean, // used for testing
  ) {
    if (cacheEnabled !== undefined) {
      this.cacheEnabled = cacheEnabled;
    } else {
      this.cacheEnabled =
        Boolean(redis) && env.LANGFUSE_CACHE_PROMPT_ENABLED === "true";
    }

    this.ttlSeconds = env.LANGFUSE_CACHE_PROMPT_TTL_SECONDS;
  }

  public async getPrompt(params: PromptParams): Promise<PromptResult | null> {
    if (params.resolve === false) {
      tagPromptCacheOutcome("bypass");
      return this.getRawPrompt(params);
    }

    let cacheKey: string | null = null;
    if (!this.cacheEnabled) {
      tagPromptCacheOutcome("disabled");
    } else {
      try {
        // Capture the namespace before reading the DB so invalidation cannot
        // move an in-flight result into the new epoch.
        cacheKey = await this.getCacheKey(params);
      } catch (e) {
        this.logError("Error getting cached prompt", e);
      }

      const cachedPrompt = cacheKey
        ? await this.getCachedPrompt(cacheKey)
        : null;

      this.incrementMetric(
        cachedPrompt
          ? PromptServiceMetrics.PromptCacheHit
          : PromptServiceMetrics.PromptCacheMiss,
      );
      tagPromptCacheOutcome(cachedPrompt ? "hit" : "miss");

      if (cachedPrompt) {
        this.logDebug("Returning cached prompt for params", params);

        return cachedPrompt;
      }
    }

    const dbPrompt = await this.getDbPrompt(params);

    if (cacheKey && dbPrompt) {
      await this.cachePrompt(cacheKey, dbPrompt);

      this.logDebug("Successfully cached prompt for params", params);
    }

    this.logDebug("Returning DB prompt for params", params);

    return dbPrompt;
  }

  private async getDbPrompt(
    params: PromptParams,
  ): Promise<PromptResult | null> {
    return this.resolvePrompt(await this.findPrompt(params));
  }

  private async getRawPrompt(
    params: PromptParams,
  ): Promise<PromptResult | null> {
    const prompt = await this.findPrompt(params);

    if (!prompt) return null;

    return {
      ...prompt,
      resolutionGraph: null,
    };
  }

  private async findPrompt(params: PromptParams): Promise<Prompt | null> {
    const { projectId, promptName, version, label } = params;

    if (version) {
      return this.prisma.prompt.findFirst({
        where: {
          projectId,
          name: promptName,
          version,
        },
      });
    }

    if (label) {
      return this.prisma.prompt.findFirst({
        where: {
          projectId,
          name: promptName,
          labels: {
            has: label,
          },
        },
      });
    }

    this.logError("Invalid prompt params", params);

    return null;
  }

  public async resolvePrompt(
    prompt: Prompt | null,
  ): Promise<PromptResult | null> {
    if (!prompt) return prompt;

    const promptGraph = await this.buildAndResolvePromptGraph({
      projectId: prompt.projectId,
      parentPrompt: prompt,
    });

    return {
      ...prompt,
      prompt: promptGraph.resolvedPrompt,
      resolutionGraph: promptGraph.graph,
    };
  }

  private async getCachedPrompt(key: string): Promise<PromptResult | null> {
    try {
      const value = await this.redis?.get(key);

      if (value) return JSON.parse(value) as PromptResult;
    } catch (e) {
      this.logError("Error getting cached prompt", e);
    }

    return null;
  }

  private async cachePrompt(key: string, prompt: PromptResult) {
    try {
      const value = JSON.stringify(prompt);

      await this.redis?.set(key, value, "EX", this.ttlSeconds);
    } catch (e) {
      this.logError("Error caching prompt", e);
    }
  }

  public async invalidateCache(
    params: Pick<PromptParams, "projectId">,
  ): Promise<void> {
    if (!this.cacheEnabled) return;

    // Rotate the epoch token to move all prompt reads/writes to a fresh namespace.
    // Old keys remain untouched and naturally expire via TTL.
    await this.redis?.set(
      this.getEpochKey(params),
      this.newEpochToken(),
      "EX",
      this.epochTtlSeconds,
    );
  }

  /**
   * Counts prompt names matching a list filter, cached under the project's
   * epoch so every prompt write (which rotates the epoch) invalidates it.
   */
  public async getPromptListCount(params: {
    projectId: string;
    filterKey: string;
    computeCount: () => Promise<number>;
  }): Promise<number> {
    if (!this.cacheEnabled) return params.computeCount();

    let key: string | null = null;
    try {
      // Read the epoch before counting: a write committing mid-count rotates
      // the epoch afterwards, so a stale count can only land under a dead key.
      const epoch = await this.getOrCreateEpoch(params);
      if (epoch) {
        const filterHash = createHash("sha256")
          .update(params.filterKey)
          .digest("base64url");
        key = `prompt_list_count:${params.projectId}:${epoch}:${filterHash}`;

        const cached = await this.redis?.get(key);
        if (cached) return Number(cached);
      }
    } catch (e) {
      this.logError("Error getting cached prompt list count", e);
    }

    const count = await params.computeCount();

    if (key) {
      try {
        await this.redis?.set(key, String(count), "EX", this.ttlSeconds);
      } catch (e) {
        this.logError("Error caching prompt list count", e);
      }
    }

    return count;
  }

  private async getCacheKey(params: PromptParams): Promise<string | null> {
    const epoch = await this.getOrCreateEpoch(params);
    if (!epoch) return null;

    const prefix = this.getCacheKeyPrefix(params, epoch);

    // Numeric labels must not share a cache entry with the same prompt version.
    const selector =
      typeof params.version === "number"
        ? `version:${params.version}`
        : `label:${params.label}`;

    return `${prefix}:${selector}`;
  }

  private getCacheKeyPrefix(
    params: Pick<PromptParams, "projectId" | "promptName">,
    epoch: string,
  ): string {
    return `prompt:${params.projectId}:${epoch}:${params.promptName}`;
  }

  private getEpochKey(params: Pick<PromptParams, "projectId">): string {
    // Important: epoch is project-scoped (not prompt-scoped) because resolved prompts
    // can include transitive dependencies across multiple prompt names.
    return `prompt_cache_epoch:${params.projectId}`;
  }

  private newEpochToken(): string {
    // 48 bits of entropy in a compact URL-safe string (8 chars).
    return randomBytes(6).toString("base64url");
  }

  private async getOrCreateEpoch(
    params: Pick<PromptParams, "projectId">,
  ): Promise<string | null> {
    const epochKey = this.getEpochKey(params);

    const currentEpoch = await this.redis?.get(epochKey);
    if (currentEpoch) return currentEpoch;

    const newEpoch = this.newEpochToken();
    await this.redis?.set(epochKey, newEpoch, "EX", this.epochTtlSeconds, "NX");

    // Return the winner value in case multiple requests initialize concurrently.
    return (await this.redis?.get(epochKey)) ?? newEpoch;
  }

  public async buildAndResolvePromptGraph(params: {
    projectId: string;
    parentPrompt: PartialPrompt;
    dependencies?: ParsedPromptDependencyTag[];
  }): Promise<ResolvedPromptGraph> {
    try {
      const { projectId, parentPrompt, dependencies } = params;

      const { promptsByFetchKey, tagsByPromptId, fetchedPromptCount } =
        await this.loadPromptGraph(projectId, parentPrompt.id, dependencies);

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
        // Nesting depth check
        if (level >= MAX_PROMPT_NESTING_DEPTH) {
          throw new LangfuseConflictError(
            `Maximum nesting depth exceeded (${MAX_PROMPT_NESTING_DEPTH})`,
          );
        }

        // Circular dependency check
        if (
          seen.has(currentPrompt.id) ||
          (currentPrompt.name === parentPrompt.name &&
            currentPrompt.id !== parentPrompt.id) // ensure that the parent prompt cannot reference a prompt of the same name but different version
        ) {
          throw new LangfuseConflictError(
            `Circular dependency detected involving prompt '${currentPrompt.name}' version ${currentPrompt.version}`,
          );
        }

        // loadPromptGraph loads every prompt reachable below the nesting limit.
        const promptDependencies = tagsByPromptId.get(currentPrompt.id);
        if (!promptDependencies) {
          throw new InternalServerError(
            `Prompt dependencies were not loaded for prompt '${currentPrompt.name}' version ${currentPrompt.version}`,
          );
        }

        // Skip the stringify/parse overhead for prompts without dependencies
        if (promptDependencies.length === 0) return currentPrompt.prompt;

        seen.add(currentPrompt.id);

        // A prompt shared by several parents is resolved once per path; its
        // edges are recorded on the first visit only.
        const recordEdges = graph.dependencies[currentPrompt.id] === undefined;
        const edges = graph.dependencies[currentPrompt.id] ?? [];
        graph.dependencies[currentPrompt.id] = edges;

        const template = this.createInterpolator(
          currentPrompt.prompt,
          promptDependencies.length,
        );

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

          template.substitute(depPrompt, resolve(depPrompt, level + 1));
        }

        seen.delete(currentPrompt.id);

        return template.result();
      };

      const resolvedPrompt = resolve(parentPrompt, 0);

      if (graph.dependencies[parentPrompt.id] !== undefined) {
        recordDistribution(
          "langfuse.prompts.resolved_length",
          JSON.stringify(resolvedPrompt).length,
        );
        recordDistribution(
          "langfuse.prompts.resolved_dependency_count",
          fetchedPromptCount,
        );
      }

      return {
        graph: Object.keys(graph.dependencies).length > 0 ? graph : null,
        resolvedPrompt,
      };
    } catch (err) {
      console.error(err);

      throw err;
    }
  }

  private createInterpolator(prompt: PartialPrompt["prompt"], count: number) {
    let source = JSON.stringify(prompt);
    let index = count > 1 ? this.indexPromptTags(source) : undefined;
    return {
      substitute: (
        dependency: PartialPrompt,
        value: PartialPrompt["prompt"],
      ) => {
        const replacement = JSON.stringify(value).slice(1, -1);
        if (!index) {
          source = this.replaceDependencyTags(source, dependency, replacement);
          return;
        }

        const replaced = index.replace(dependency, replacement);
        // A child can introduce a tag for a later dependency.
        if (replaced && this.mayFormTag(replacement)) {
          source = index.render();
          index = this.indexPromptTags(source);
        }
      },
      result: () => JSON.parse(index?.render() ?? source),
    };
  }

  private replaceDependencyTags(
    source: string,
    depPrompt: PartialPrompt,
    replacement: string,
  ) {
    const versionPattern = `@@@langfusePrompt:name=${escapeRegex(depPrompt.name)}\\|version=${escapeRegex(depPrompt.version)}@@@`;
    const labelPatterns = depPrompt.labels.map(
      (label) =>
        `@@@langfusePrompt:name=${escapeRegex(depPrompt.name)}\\|label=${escapeRegex(label)}@@@`,
    );
    const combinedPattern = [versionPattern, ...labelPatterns].join("|");
    const regex = new RegExp(combinedPattern, "g");
    const occurrences = source.match(regex)?.length ?? 0;
    this.checkExpansionSize(source.length, occurrences, replacement);
    return source.replace(regex, () => replacement);
  }

  // Index the original JSON once instead of searching and rebuilding a growing
  // string for every dependency. Ambiguous delimiters need sequential matching.
  private indexPromptTags(source: string) {
    const parts: string[] = [];
    const slots = new Map<string, number[]>();
    let cursor = 0;
    for (const match of source.matchAll(PromptDependencyRegex)) {
      const literal = source.slice(cursor, match.index);
      if (
        this.mayFormTag(literal) ||
        match[1].includes("@") ||
        !match[1].includes("|")
      ) {
        return undefined;
      }
      parts.push(literal);
      const positions = slots.get(match[0]) ?? [];
      positions.push(parts.length);
      slots.set(match[0], positions);
      parts.push(match[0]);
      cursor = match.index + match[0].length;
    }
    const tail = source.slice(cursor);
    if (this.mayFormTag(tail)) return undefined;
    parts.push(tail);

    let length = source.length;
    return {
      replace: (dependency: PartialPrompt, replacement: string) => {
        const prefix = `@@@langfusePrompt:name=${dependency.name}|`;
        const tags = [
          `${prefix}version=${dependency.version}@@@`,
          ...dependency.labels.map((label) => `${prefix}label=${label}@@@`),
        ];
        let occurrences = 0;
        let removed = 0;
        for (const tag of tags) {
          const positions = slots.get(tag);
          if (!positions) continue;
          // Version and label references can resolve to the same prompt.
          slots.delete(tag);
          occurrences += positions.length;
          removed += positions.length * tag.length;
          for (const position of positions) parts[position] = replacement;
        }
        this.checkExpansionSize(length, occurrences, replacement);
        length += occurrences * replacement.length - removed;
        return occurrences > 0;
      },
      render: () => parts.join(""),
    };
  }

  private mayFormTag(fragment: string) {
    if (fragment.includes("@@@") || fragment.endsWith("@")) return true;
    // A preceding tag's closing @@@ can double as the next opener, even
    // when part of the marker comes from another substitution.
    const head = fragment.replace(/^@{1,2}/, "");
    const marker = "langfusePrompt:";
    return (
      head.length > 0 && (head.startsWith(marker) || marker.startsWith(head))
    );
  }

  private checkExpansionSize(
    length: number,
    occurrences: number,
    value: string,
  ) {
    // Preserve the limit's conservative accounting for escaped dollar signs,
    // but track actual JSON length between successive replacements.
    const escapedLength = value.replace(/\$/g, "$$$$").length;
    if (length + occurrences * escapedLength > MAX_RESOLVED_PROMPT_LENGTH) {
      throw new LangfuseConflictError(
        `Resolved prompt exceeds maximum size (${MAX_RESOLVED_PROMPT_LENGTH} characters)`,
      );
    }
  }

  /**
   * Loads every prompt that resolving `rootId` can reach, breadth-first, with
   * one dependency query and one prompt query per nesting level (more only
   * past MAX_ROWS_PER_QUERY). Prompts at the last level are loaded but not
   * expanded, since resolving them exceeds the nesting limit; missing and
   * non-text prompts are not expanded either, since resolution rejects them.
   *
   * `rootDependencies` is passed when a prompt is being created: its tags come
   * from its content, and it has no stored dependency rows yet.
   */
  private async loadPromptGraph(
    projectId: string,
    rootId: string,
    rootDependencies: ParsedPromptDependencyTag[] | undefined,
  ): Promise<{
    promptsByFetchKey: Map<string, Prompt | null>;
    tagsByPromptId: Map<string, ParsedPromptDependencyTag[]>;
    fetchedPromptCount: number;
  }> {
    const promptsByFetchKey = new Map<string, Prompt | null>();
    const tagsByPromptId = new Map<string, ParsedPromptDependencyTag[]>();
    if (rootDependencies) tagsByPromptId.set(rootId, rootDependencies);
    let fetchedPromptCount = 0;

    let frontier = [rootId];
    for (
      let level = 0;
      level < MAX_PROMPT_NESTING_DEPTH && frontier.length > 0;
      level++
    ) {
      const levelTagLists: ParsedPromptDependencyTag[][] = [];
      const unloadedIds: string[] = [];
      for (const id of frontier) {
        const tags = tagsByPromptId.get(id);
        if (tags) levelTagLists.push(tags);
        else unloadedIds.push(id);
      }
      const loadedTags = await this.fetchDependencyTags(projectId, unloadedIds);
      for (const [id, tags] of loadedTags) {
        tagsByPromptId.set(id, tags);
        levelTagLists.push(tags);
      }

      const newlyFetched = await this.fetchMissingDependencyPrompts(
        projectId,
        levelTagLists.flat(),
        promptsByFetchKey,
      );
      fetchedPromptCount += newlyFetched.size;

      const nextIds = new Set<string>();
      for (const [fetchKey, prompt] of newlyFetched) {
        promptsByFetchKey.set(fetchKey, prompt);
        if (prompt?.type === "text" && !tagsByPromptId.has(prompt.id)) {
          nextIds.add(prompt.id);
        }
      }
      frontier = Array.from(nextIds);
    }

    return { promptsByFetchKey, tagsByPromptId, fetchedPromptCount };
  }

  /**
   * Fetches the stored dependency tags of the given parent prompts. Every
   * parent is in the result, with an empty list when it has no dependencies.
   */
  private async fetchDependencyTags(
    projectId: string,
    parentIds: string[],
  ): Promise<Map<string, ParsedPromptDependencyTag[]>> {
    const tagsByParent = new Map<string, ParsedPromptDependencyTag[]>(
      parentIds.map((id) => [id, []]),
    );
    for (let start = 0; start < parentIds.length; start += MAX_ROWS_PER_QUERY) {
      const rows = await this.prisma.promptDependency.findMany({
        where: {
          projectId,
          parentId: { in: parentIds.slice(start, start + MAX_ROWS_PER_QUERY) },
        },
        select: {
          parentId: true,
          childName: true,
          childLabel: true,
          childVersion: true,
        },
        // Postgres guarantees no row order. Sorting keeps the resolution
        // graph's edges, which the API returns, identical across requests.
        orderBy: [
          { childName: "asc" },
          { childLabel: "asc" },
          { childVersion: "asc" },
        ],
      });
      for (const dep of rows) {
        tagsByParent.get(dep.parentId)?.push(toDependencyTag(dep));
      }
    }
    return tagsByParent;
  }

  /**
   * Fetches every dependency not yet in `promptsByFetchKey`. Returns the newly
   * fetched prompts by fetch key, null when missing.
   */
  private async fetchMissingDependencyPrompts(
    projectId: string,
    dependencies: ParsedPromptDependencyTag[],
    promptsByFetchKey: ReadonlyMap<string, Prompt | null>,
  ): Promise<Map<string, Prompt | null>> {
    const missingDeps = new Map<string, ParsedPromptDependencyTag>();
    for (const dep of dependencies) {
      const fetchKey = getDependencyFetchKey(dep);
      if (!promptsByFetchKey.has(fetchKey)) missingDeps.set(fetchKey, dep);
    }
    const newlyFetched = new Map<string, Prompt | null>();
    if (missingDeps.size === 0) return newlyFetched;

    const missing = Array.from(missingDeps.values());
    const rowsByName = new Map<string, Prompt[]>();
    for (let start = 0; start < missing.length; start += MAX_ROWS_PER_QUERY) {
      const rows = await this.prisma.prompt.findMany({
        where: {
          projectId,
          OR: missing.slice(start, start + MAX_ROWS_PER_QUERY).map((dep) => ({
            name: dep.name,
            ...(dep.type === "version"
              ? { version: dep.version }
              : { labels: { has: dep.label } }),
          })),
        },
      });
      for (const row of rows) {
        const sameName = rowsByName.get(row.name) ?? [];
        sameName.push(row);
        rowsByName.set(row.name, sameName);
      }
    }
    for (const [fetchKey, dep] of missingDeps) {
      // A label points to at most one version of a prompt name.
      const match = rowsByName
        .get(dep.name)
        ?.find((row) =>
          dep.type === "version"
            ? row.version === dep.version
            : row.labels.includes(dep.label),
        );
      newlyFetched.set(fetchKey, match ?? null);
    }
    return newlyFetched;
  }

  private logError(message: string, ...args: any[]) {
    logger.error(`[PromptService] ${message}`, ...args);
  }

  private logDebug(message: string, ...args: any[]) {
    logger.debug(`[PromptService] ${message}`, ...args);
  }

  private incrementMetric(name: PromptServiceMetrics, value = 1) {
    try {
      this.metricIncrementer?.(name, value);
    } catch (e) {
      this.logError("Error incrementing metric", name, e);
    }
  }
}

function tagPromptCacheOutcome(
  outcome: "hit" | "miss" | "bypass" | "disabled",
) {
  addTagsToCurrentSpan({ "langfuse.prompt.cache": outcome });
}

function getDependencyFetchKey(dep: ParsedPromptDependencyTag) {
  return `${dep.name}|${dep.type}|${dep.type === "version" ? dep.version : dep.label}`;
}

function toDependencyTag(dep: {
  childName: string;
  childLabel: string | null;
  childVersion: number | null;
}): ParsedPromptDependencyTag {
  if (dep.childVersion !== null) {
    return { name: dep.childName, type: "version", version: dep.childVersion };
  }
  if (dep.childLabel !== null) {
    return { name: dep.childName, type: "label", label: dep.childLabel };
  }
  throw new LangfuseConflictError(
    `Prompt dependency is malformed: ${dep.childName}`,
  );
}

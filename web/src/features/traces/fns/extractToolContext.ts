/**
 * Which tool definitions were in the model's context for one LLM call.
 *
 * With provider tool search, a request sends every tool definition, but the
 * ones marked for deferred loading stay out of the model's context until a
 * tool search returns a reference to them. Marked as deferred are:
 * - Anthropic and OpenAI request tools with `defer_loading: true`
 * - AI SDK call tools with `providerOptions.<provider>.deferLoading: true`
 * - tools inside a namespace that is itself deferred
 *
 * A tool search result names the tools it loaded:
 * - Anthropic `tool_reference` blocks (`tool_name`), inside a
 *   `tool_search_tool_result`
 * - AI SDK `tool_reference` values (`toolName`), inside a tool result
 * - OpenAI `tool_search_output` items, which carry the loaded definitions
 *
 * Results count from both the call's input (earlier turns, which stay in
 * context) and its output (a server-side search the model ran during the
 * call). A deferred tool the call invoked was in context too; callers add
 * that from their own tool call bookkeeping.
 */
type ToolContext = {
  deferredToolNames: ReadonlySet<string>;
  /** Deferred tools a tool search in the input or output returned. */
  searchLoadedToolNames: ReadonlySet<string>;
};

// Deep enough for `messages[i].content[j].output.value[k]` and
// `messages[i].content[j].content.tool_references[k]`, with headroom.
const MAX_REFERENCE_SEARCH_DEPTH = 12;
const TOOL_REFERENCE_MARKER = "tool_reference";
const TOOL_SEARCH_OUTPUT_MARKER = "tool_search_output";

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function parseIfJsonString(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function getToolName(tool: Record<string, unknown>): string | undefined {
  const fn = asRecord(tool.function);
  const name = fn?.name ?? tool.name;
  return typeof name === "string" && name.length > 0 ? name : undefined;
}

function hasDeferLoadingFlag(value: Record<string, unknown> | undefined) {
  return value?.defer_loading === true || value?.deferLoading === true;
}

function isDeferredToolDefinition(tool: Record<string, unknown>): boolean {
  if (hasDeferLoadingFlag(tool) || hasDeferLoadingFlag(asRecord(tool.function)))
    return true;

  const providerOptions = asRecord(tool.providerOptions);
  if (!providerOptions) return false;

  return Object.values(providerOptions).some((options) =>
    hasDeferLoadingFlag(asRecord(options)),
  );
}

function collectDeferredToolNames(
  tools: unknown,
  deferred: Set<string>,
  inheritedDeferred = false,
): void {
  const parsedTools = parseIfJsonString(tools);
  if (!Array.isArray(parsedTools)) return;

  for (const entry of parsedTools) {
    const tool = asRecord(parseIfJsonString(entry));
    if (!tool) continue;

    const isDeferred = inheritedDeferred || isDeferredToolDefinition(tool);
    if (Array.isArray(tool.tools)) {
      collectDeferredToolNames(tool.tools, deferred, isDeferred);
      continue;
    }

    const name = getToolName(tool);
    if (isDeferred && name) deferred.add(name);
  }
}

function getRequestToolSources(input: unknown, output: unknown): unknown[] {
  const sources: unknown[] = [];
  const inputRecord = asRecord(input);
  if (inputRecord) {
    sources.push(inputRecord.tools);
    if (Array.isArray(inputRecord.messages)) {
      for (const message of inputRecord.messages) {
        sources.push(asRecord(message)?.tools);
      }
    }
  }

  // OpenAI Responses objects echo the request's tools.
  const outputRecord = asRecord(output);
  if (outputRecord && Array.isArray(outputRecord.output)) {
    sources.push(outputRecord.tools);
  }

  return sources;
}

function collectSearchLoadedToolNames(
  value: unknown,
  loaded: Set<string>,
  depth: number,
): void {
  if (depth > MAX_REFERENCE_SEARCH_DEPTH || value == null) return;

  if (typeof value === "string") {
    // Tool results are often recorded as JSON text.
    if (
      value.includes(TOOL_REFERENCE_MARKER) ||
      value.includes(TOOL_SEARCH_OUTPUT_MARKER)
    ) {
      const parsed = parseIfJsonString(value);
      if (typeof parsed !== "string") {
        collectSearchLoadedToolNames(parsed, loaded, depth + 1);
      }
    }
    return;
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      collectSearchLoadedToolNames(item, loaded, depth + 1);
    }
    return;
  }

  const record = asRecord(value);
  if (!record) return;

  if (record.type === TOOL_REFERENCE_MARKER) {
    const name = record.tool_name ?? record.toolName;
    if (typeof name === "string") loaded.add(name);
    return;
  }

  if (record.type === TOOL_SEARCH_OUTPUT_MARKER) {
    const names = new Set<string>();
    collectDeferredToolNames(record.tools, names, true);
    for (const name of names) loaded.add(name);
    return;
  }

  for (const [key, child] of Object.entries(record)) {
    // Request tool definitions are what tool search loads from, not results.
    if (depth === 0 && key === "tools") continue;
    collectSearchLoadedToolNames(child, loaded, depth + 1);
  }
}

/**
 * Returns `undefined` when the call deferred no tools: then every tool
 * definition of the call was in context.
 */
export function extractToolContext(
  input: unknown,
  output: unknown,
): ToolContext | undefined {
  const parsedInput = parseIfJsonString(input);
  const parsedOutput = parseIfJsonString(output);

  const deferredToolNames = new Set<string>();
  for (const tools of getRequestToolSources(parsedInput, parsedOutput)) {
    collectDeferredToolNames(tools, deferredToolNames);
  }
  if (deferredToolNames.size === 0) return undefined;

  const referencedToolNames = new Set<string>();
  collectSearchLoadedToolNames(parsedInput, referencedToolNames, 0);
  collectSearchLoadedToolNames(parsedOutput, referencedToolNames, 0);

  const searchLoadedToolNames = new Set(
    [...referencedToolNames].filter((name) => deferredToolNames.has(name)),
  );

  return { deferredToolNames, searchLoadedToolNames };
}

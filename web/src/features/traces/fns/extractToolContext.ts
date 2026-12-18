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
 * A deferred tool is known to be loaded when a search result in the call's
 * input (earlier turns, which stay in context) or output (a server-side search
 * the model ran during the call) names it, or when the input already calls it.
 * Callers add the tools the output calls from their own bookkeeping.
 *
 * Some tracers record a search call in the output but drop its result. Then
 * any deferred tool may have been loaded during the call, and
 * `hasUnrecordedSearchResult` is set.
 */
type ToolContext = {
  deferredToolNames: ReadonlySet<string>;
  /** Deferred tools known to be in context. */
  loadedToolNames: ReadonlySet<string>;
  hasUnrecordedSearchResult: boolean;
};

type SearchEvidence = {
  loadedToolNames: string[];
  calledToolNames: string[];
  searchCallCount: number;
  searchResultCount: number;
};

// Deep enough for `messages[i].content[j].output.value[k]` and
// `messages[i].content[j].content.tool_references[k]`, with headroom.
const MAX_SEARCH_DEPTH = 12;
const TOOL_REFERENCE_TYPE = "tool_reference";
const TOOL_SEARCH_OUTPUT_TYPE = "tool_search_output";
const TOOL_SEARCH_RESULT_TYPES = new Set([
  TOOL_REFERENCE_TYPE,
  TOOL_SEARCH_OUTPUT_TYPE,
  "tool_search_tool_result",
]);
const TOOL_CALL_TYPES = new Set([
  "tool-call",
  "tool_use",
  "server_tool_use",
  "function_call",
  "tool_search_call",
]);
const JSON_TEXT_MARKERS = [TOOL_REFERENCE_TYPE, "tool_search"];
const NO_EVIDENCE: SearchEvidence = {
  loadedToolNames: [],
  calledToolNames: [],
  searchCallCount: 0,
  searchResultCount: 0,
};

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function parseIfJsonString(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function mergeEvidence(parts: SearchEvidence[]): SearchEvidence {
  return {
    loadedToolNames: parts.flatMap((part) => part.loadedToolNames),
    calledToolNames: parts.flatMap((part) => part.calledToolNames),
    searchCallCount: parts.reduce((sum, part) => sum + part.searchCallCount, 0),
    searchResultCount: parts.reduce(
      (sum, part) => sum + part.searchResultCount,
      0,
    ),
  };
}

function getToolName(tool: Record<string, unknown>): string | undefined {
  return asString(asRecord(tool.function)?.name) ?? asString(tool.name);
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

// Anthropic `tool_search_tool_*` and OpenAI `tool_search` request tools, and
// AI SDK provider tools such as `anthropic.tool_search_bm25_20251119`.
function isToolSearchDefinition(tool: Record<string, unknown>): boolean {
  const type = asString(tool.type) ?? "";
  const id = asString(tool.id) ?? "";
  return type.startsWith("tool_search") || id.includes("tool_search");
}

function parseToolDefinitions(tools: unknown): Record<string, unknown>[] {
  const parsedTools = parseIfJsonString(tools);
  if (!Array.isArray(parsedTools)) return [];

  return parsedTools.flatMap((entry) => {
    const tool = asRecord(parseIfJsonString(entry));
    return tool ? [tool] : [];
  });
}

function getDeferredToolNames(
  tools: unknown,
  inheritedDeferred = false,
): string[] {
  return parseToolDefinitions(tools).flatMap((tool) => {
    const isDeferred = inheritedDeferred || isDeferredToolDefinition(tool);
    if (Array.isArray(tool.tools)) {
      return getDeferredToolNames(tool.tools, isDeferred);
    }

    const name = getToolName(tool);
    return isDeferred && name ? [name] : [];
  });
}

function getToolSearchToolNames(tools: unknown): string[] {
  return parseToolDefinitions(tools).flatMap((tool) => {
    const name = getToolName(tool);
    return isToolSearchDefinition(tool) && name ? [name] : [];
  });
}

function getRequestToolSources(input: unknown, output: unknown): unknown[] {
  const inputRecord = asRecord(input);
  const messageTools = Array.isArray(inputRecord?.messages)
    ? inputRecord.messages.map((message) => asRecord(message)?.tools)
    : [];

  // OpenAI Responses objects echo the request's tools.
  const outputRecord = asRecord(output);
  const echoedTools = Array.isArray(outputRecord?.output)
    ? [outputRecord.tools]
    : [];

  return [inputRecord?.tools, ...messageTools, ...echoedTools];
}

function getCalledToolName(record: Record<string, unknown>) {
  const fn = asRecord(record.function);
  if (fn && "arguments" in fn) return asString(fn.name);

  const type = asString(record.type);
  if (type !== undefined && TOOL_CALL_TYPES.has(type)) {
    return asString(record.toolName) ?? asString(record.name) ?? type;
  }

  // Untyped AI SDK style calls, e.g. `{ toolCallId, toolName, args }`.
  const hasArguments = "args" in record || "input" in record;
  if (type === undefined && asString(record.toolCallId) && hasArguments) {
    return asString(record.toolName);
  }

  return undefined;
}

function isToolSearchResult(
  record: Record<string, unknown>,
  searchToolNames: ReadonlySet<string>,
): boolean {
  const type = asString(record.type);
  if (type !== undefined && TOOL_SEARCH_RESULT_TYPES.has(type)) return true;

  const toolName = asString(record.toolName);
  return (
    type === "tool-result" &&
    toolName !== undefined &&
    searchToolNames.has(toolName)
  );
}

function getLoadedToolNames(record: Record<string, unknown>): string[] {
  if (record.type === TOOL_SEARCH_OUTPUT_TYPE) {
    return getDeferredToolNames(record.tools, true);
  }

  const name = asString(record.tool_name) ?? asString(record.toolName);
  return record.type === TOOL_REFERENCE_TYPE && name ? [name] : [];
}

function findEvidenceInJsonText(
  value: string,
  searchToolNames: ReadonlySet<string>,
  depth: number,
): SearchEvidence {
  // Tool results are often recorded as JSON text.
  if (!JSON_TEXT_MARKERS.some((marker) => value.includes(marker))) {
    return NO_EVIDENCE;
  }

  const parsed = parseIfJsonString(value);
  if (typeof parsed === "string") return NO_EVIDENCE;

  return findSearchEvidence(parsed, searchToolNames, depth + 1);
}

function findEvidenceInRecord(
  record: Record<string, unknown>,
  searchToolNames: ReadonlySet<string>,
  depth: number,
): SearchEvidence {
  const calledToolName = getCalledToolName(record);
  if (calledToolName !== undefined) {
    const isSearchCall =
      record.type === "tool_search_call" || searchToolNames.has(calledToolName);
    return {
      ...NO_EVIDENCE,
      calledToolNames: [calledToolName],
      searchCallCount: isSearchCall ? 1 : 0,
    };
  }

  const ownEvidence: SearchEvidence = {
    ...NO_EVIDENCE,
    loadedToolNames: getLoadedToolNames(record),
    searchResultCount: isToolSearchResult(record, searchToolNames) ? 1 : 0,
  };
  if (ownEvidence.loadedToolNames.length > 0) return ownEvidence;

  const childEvidence = Object.entries(record)
    // Request tool definitions are what tool search loads from, not results.
    .filter(([key]) => depth > 0 || key !== "tools")
    .map(([, child]) => findSearchEvidence(child, searchToolNames, depth + 1));

  return mergeEvidence([ownEvidence, ...childEvidence]);
}

function findSearchEvidence(
  value: unknown,
  searchToolNames: ReadonlySet<string>,
  depth: number,
): SearchEvidence {
  if (depth > MAX_SEARCH_DEPTH || value == null) return NO_EVIDENCE;

  if (typeof value === "string") {
    return findEvidenceInJsonText(value, searchToolNames, depth);
  }

  if (Array.isArray(value)) {
    return mergeEvidence(
      value.map((item) => findSearchEvidence(item, searchToolNames, depth + 1)),
    );
  }

  const record = asRecord(value);
  if (!record) return NO_EVIDENCE;

  return findEvidenceInRecord(record, searchToolNames, depth);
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
  const toolSources = getRequestToolSources(parsedInput, parsedOutput);

  const deferredToolNames = new Set(
    toolSources.flatMap((tools) => getDeferredToolNames(tools)),
  );
  if (deferredToolNames.size === 0) return undefined;

  const searchToolNames = new Set(
    toolSources.flatMap((tools) => getToolSearchToolNames(tools)),
  );
  const inputEvidence = findSearchEvidence(parsedInput, searchToolNames, 0);
  const outputEvidence = findSearchEvidence(parsedOutput, searchToolNames, 0);

  const loadedToolNames = new Set(
    [
      ...inputEvidence.loadedToolNames,
      ...inputEvidence.calledToolNames,
      ...outputEvidence.loadedToolNames,
    ].filter((name) => deferredToolNames.has(name)),
  );

  return {
    deferredToolNames,
    loadedToolNames,
    hasUnrecordedSearchResult:
      outputEvidence.searchCallCount > 0 &&
      outputEvidence.searchResultCount === 0,
  };
}

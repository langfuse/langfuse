import {
  GATEWAY_VIRTUAL_MODEL_DEFAULT_FALLBACK_TAGS,
  GATEWAY_VIRTUAL_MODEL_SERVER_ERROR_FALLBACK_CODES,
} from "@/src/features/ai-gateway/constants/gatewayVirtualModels";
import {
  type GatewayVirtualModelConfig,
  GatewayVirtualModelConfigSchema,
  type GatewayVirtualModelJsonValue,
} from "@/src/features/ai-gateway/types/gatewayVirtualModel";
import type {
  VirtualModelBodyRuleDraft,
  VirtualModelConfigDraft,
  VirtualModelHeaderRuleDraft,
} from "@/src/features/ai-gateway/components/GatewayVirtualModelDialogController/components/GatewayVirtualModelFormDialog/fns/emptyVirtualModelConfigDraft";

const FORBIDDEN_PATH_SEGMENTS = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

export type VirtualModelConfigDraftErrors = {
  body?: string;
  timeoutMs?: string;
  ttftTimeoutMs?: string;
  retries?: string;
  fallbackStatusCodes?: string;
  headers?: string;
};

export type ParsedVirtualModelConfigDraft = {
  config: GatewayVirtualModelConfig | undefined;
  errors: VirtualModelConfigDraftErrors;
  hasErrors: boolean;
  hasOverrides: boolean;
};

export function parseVirtualModelConfigDraft(
  draft: VirtualModelConfigDraft,
): ParsedVirtualModelConfigDraft {
  const errors: VirtualModelConfigDraftErrors = {};

  const { defaultParams, overrideParams, dropParams } = parseBodyRules(
    draft.bodyRules,
    errors,
  );
  const timeoutMs = parseOptionalInteger(
    draft.timeoutMsText,
    "timeoutMs",
    errors,
  );
  const ttftTimeoutMs = parseOptionalInteger(
    draft.ttftTimeoutMsText,
    "ttftTimeoutMs",
    errors,
  );
  const fallbackStatusCodes = parseFallbackTags(draft.fallbackOn, errors);
  const headers = parseHeaderRules(draft.headerRules, errors);

  const candidate: Record<string, unknown> = {
    ...(defaultParams ? { defaultParams } : {}),
    ...(overrideParams ? { overrideParams } : {}),
    ...(dropParams.length > 0 ? { dropParams } : {}),
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    ...(ttftTimeoutMs !== undefined ? { ttftTimeoutMs } : {}),
    ...(draft.retries > 0 ? { retries: draft.retries } : {}),
    ...(fallbackStatusCodes ? { fallbackStatusCodes } : {}),
    ...(headers ? { headers } : {}),
  };

  const parsed = GatewayVirtualModelConfigSchema.safeParse(candidate);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      assignSchemaIssue(issue.path, issue.message, errors);
    }
  }

  const hasErrors = Object.values(errors).some(Boolean);
  const config =
    !hasErrors && parsed.success && Object.keys(parsed.data).length > 0
      ? parsed.data
      : undefined;

  return {
    config,
    errors,
    hasErrors,
    hasOverrides: hasConfiguredOverrides(draft),
  };
}

function hasConfiguredOverrides(draft: VirtualModelConfigDraft): boolean {
  return (
    draft.bodyRules.length > 0 ||
    draft.headerRules.length > 0 ||
    draft.timeoutMsText.trim().length > 0 ||
    draft.ttftTimeoutMsText.trim().length > 0 ||
    draft.retries > 0 ||
    !isDefaultFallbackTags(draft.fallbackOn)
  );
}

function isDefaultFallbackTags(tags: readonly string[]): boolean {
  return (
    tags.length === GATEWAY_VIRTUAL_MODEL_DEFAULT_FALLBACK_TAGS.length &&
    GATEWAY_VIRTUAL_MODEL_DEFAULT_FALLBACK_TAGS.every(
      (code, index) => tags[index] === code,
    )
  );
}

type ParamTree = Map<string, ParamTree | GatewayVirtualModelJsonValue>;

function parseBodyRules(
  rules: readonly VirtualModelBodyRuleDraft[],
  errors: VirtualModelConfigDraftErrors,
): {
  defaultParams?: Record<string, GatewayVirtualModelJsonValue>;
  overrideParams?: Record<string, GatewayVirtualModelJsonValue>;
  dropParams: string[];
} {
  const defaultTree: ParamTree = new Map();
  const overrideTree: ParamTree = new Map();
  const dropParams: string[] = [];

  for (const rule of rules) {
    const path = rule.path.trim();
    const rawValue = rule.value.trim();
    if (!path && !rawValue) continue;
    if (!path) {
      if (!errors.body) errors.body = "Parameter path is required";
      continue;
    }
    if (rule.op === "remove") {
      dropParams.push(path);
      continue;
    }
    const parsedRule = parseTypedBodyValue(rule, path);
    if (!parsedRule.ok) {
      if (!errors.body) errors.body = parsedRule.error;
      continue;
    }
    const targetTree = rule.op === "default" ? defaultTree : overrideTree;
    const pathError = insertIntoParamTree(targetTree, path, parsedRule.value);
    if (pathError && !errors.body) {
      errors.body = pathError;
    }
  }

  return {
    defaultParams:
      defaultTree.size > 0 ? paramTreeToRecord(defaultTree) : undefined,
    overrideParams:
      overrideTree.size > 0 ? paramTreeToRecord(overrideTree) : undefined,
    dropParams,
  };
}

function parseTypedBodyValue(
  rule: VirtualModelBodyRuleDraft,
  path: string,
):
  | { ok: true; value: GatewayVirtualModelJsonValue }
  | { ok: false; error: string } {
  switch (rule.valueType) {
    case "string": {
      if (rule.value.length === 0) {
        return { ok: false, error: `Enter a value for ${path}` };
      }
      return { ok: true, value: rule.value };
    }
    case "number": {
      const trimmed = rule.value.trim();
      if (!trimmed) {
        return { ok: false, error: `Enter a number for ${path}` };
      }
      const num = Number(trimmed);
      if (!Number.isFinite(num)) {
        return { ok: false, error: `Value for ${path} must be a valid number` };
      }
      return { ok: true, value: num };
    }
    case "boolean": {
      return { ok: true, value: rule.value !== "false" };
    }
    case "json": {
      const trimmed = rule.value.trim();
      if (!trimmed) {
        return { ok: false, error: `Enter a JSON value for ${path}` };
      }
      try {
        return {
          ok: true,
          value: JSON.parse(trimmed) as GatewayVirtualModelJsonValue,
        };
      } catch {
        return { ok: false, error: `Value for ${path} must be valid JSON` };
      }
    }
  }
}

function insertIntoParamTree(
  root: ParamTree,
  path: string,
  value: GatewayVirtualModelJsonValue,
): string | null {
  const segments = path.split(".");
  if (
    segments.some(
      (segment) =>
        segment.length === 0 ||
        /\s/.test(segment) ||
        segment.includes("[") ||
        segment.includes("]") ||
        FORBIDDEN_PATH_SEGMENTS.has(segment),
    )
  ) {
    return `Invalid parameter path: ${path}`;
  }
  let current = root;
  for (let index = 0; index < segments.length - 1; index++) {
    const segment = segments[index]!;
    const existing = current.get(segment);
    if (existing === undefined) {
      const next: ParamTree = new Map();
      current.set(segment, next);
      current = next;
    } else if (existing instanceof Map) {
      current = existing;
    } else {
      return `Conflicting rules for parameter path: ${path}`;
    }
  }
  const leaf = segments[segments.length - 1]!;
  if (current.get(leaf) instanceof Map) {
    return `Conflicting rules for parameter path: ${path}`;
  }
  current.set(leaf, value);
  return null;
}

function paramTreeToRecord(
  tree: ParamTree,
): Record<string, GatewayVirtualModelJsonValue> {
  return Object.fromEntries(
    Array.from(tree.entries(), ([key, node]) => [
      key,
      node instanceof Map ? paramTreeToRecord(node) : node,
    ]),
  );
}

function parseOptionalInteger(
  raw: string,
  field: "timeoutMs" | "ttftTimeoutMs",
  errors: VirtualModelConfigDraftErrors,
): number | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (!/^\d+$/.test(trimmed)) {
    errors[field] = "Enter a whole number";
    return undefined;
  }
  return Number.parseInt(trimmed, 10);
}

function parseFallbackTags(
  tags: readonly string[],
  errors: VirtualModelConfigDraftErrors,
): number[] | undefined {
  if (isDefaultFallbackTags(tags)) return undefined;
  if (tags.length === 0) {
    errors.fallbackStatusCodes =
      "Add at least one status code or reset to defaults";
    return undefined;
  }
  const codes = new Set<number>();
  for (const raw of tags) {
    const token = raw.trim().toLowerCase();
    if (token === "5xx") {
      for (const code of GATEWAY_VIRTUAL_MODEL_SERVER_ERROR_FALLBACK_CODES) {
        codes.add(code);
      }
      continue;
    }
    if (!/^[45]\d{2}$/.test(token)) {
      errors.fallbackStatusCodes = `Invalid HTTP status code: ${raw}`;
      return undefined;
    }
    codes.add(Number.parseInt(token, 10));
  }
  return [...codes].sort((a, b) => a - b);
}

function parseHeaderRules(
  rules: readonly VirtualModelHeaderRuleDraft[],
  errors: VirtualModelConfigDraftErrors,
):
  | { set?: Record<string, string>; remove?: string[]; forward?: string[] }
  | undefined {
  const setEntries: [string, string][] = [];
  const seenSet = new Set<string>();
  const remove: string[] = [];
  const forward: string[] = [];

  for (const rule of rules) {
    const name = rule.name.trim();
    if (!name && !rule.value) continue;
    if (!name) {
      if (!errors.headers) errors.headers = "Header name is required";
      continue;
    }
    if (rule.op === "set") {
      const lower = name.toLowerCase();
      if (seenSet.has(lower)) {
        if (!errors.headers) errors.headers = `Duplicate header name: ${name}`;
        continue;
      }
      seenSet.add(lower);
      setEntries.push([name, rule.value]);
    } else if (rule.op === "remove") {
      remove.push(name);
    } else {
      forward.push(name);
    }
  }

  const hasAny =
    setEntries.length > 0 || remove.length > 0 || forward.length > 0;
  if (!hasAny) return undefined;

  return {
    ...(setEntries.length > 0 ? { set: Object.fromEntries(setEntries) } : {}),
    ...(remove.length > 0 ? { remove } : {}),
    ...(forward.length > 0 ? { forward } : {}),
  };
}

function assignSchemaIssue(
  path: readonly PropertyKey[],
  message: string,
  errors: VirtualModelConfigDraftErrors,
) {
  const root = path[0];
  if (
    (root === "defaultParams" ||
      root === "overrideParams" ||
      root === "dropParams") &&
    !errors.body
  ) {
    errors.body = message;
  } else if (root === "timeoutMs" && !errors.timeoutMs) {
    errors.timeoutMs = message;
  } else if (root === "ttftTimeoutMs" && !errors.ttftTimeoutMs) {
    errors.ttftTimeoutMs = message;
  } else if (root === "retries" && !errors.retries) {
    errors.retries = message;
  } else if (root === "fallbackStatusCodes" && !errors.fallbackStatusCodes) {
    errors.fallbackStatusCodes = message;
  } else if (root === "headers" && !errors.headers) {
    errors.headers = message;
  }
}

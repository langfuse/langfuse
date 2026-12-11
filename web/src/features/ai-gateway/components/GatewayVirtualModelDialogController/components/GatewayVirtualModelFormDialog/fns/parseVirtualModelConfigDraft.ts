import {
  GATEWAY_VIRTUAL_MODEL_DEFAULT_FALLBACK_TAGS,
  GATEWAY_VIRTUAL_MODEL_PARAM_KEY_PATTERN,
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

const FORBIDDEN_PARAM_KEYS = new Set(["__proto__", "constructor", "prototype"]);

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

function parseBodyRules(
  rules: readonly VirtualModelBodyRuleDraft[],
  errors: VirtualModelConfigDraftErrors,
): {
  defaultParams?: Record<string, GatewayVirtualModelJsonValue>;
  overrideParams?: Record<string, GatewayVirtualModelJsonValue>;
  dropParams: string[];
} {
  const defaultMap = new Map<string, GatewayVirtualModelJsonValue>();
  const overrideMap = new Map<string, GatewayVirtualModelJsonValue>();
  const dropParams: string[] = [];

  for (const rule of rules) {
    const key = rule.key.trim();
    const rawValue = rule.value.trim();
    if (!key && !rawValue) continue;
    if (!key) {
      if (!errors.body) errors.body = "Parameter name is required";
      continue;
    }
    if (
      FORBIDDEN_PARAM_KEYS.has(key) ||
      !GATEWAY_VIRTUAL_MODEL_PARAM_KEY_PATTERN.test(key)
    ) {
      if (!errors.body) {
        errors.body =
          "Use a top-level parameter name (for example, max_tokens or thinking)";
      }
      continue;
    }
    if (rule.op === "remove") {
      dropParams.push(key);
      continue;
    }
    const parsedRule = parseTypedBodyValue(rule, key);
    if (!parsedRule.ok) {
      if (!errors.body) errors.body = parsedRule.error;
      continue;
    }
    const targetMap = rule.op === "default" ? defaultMap : overrideMap;
    if (targetMap.has(key)) {
      if (!errors.body) errors.body = `Duplicate parameter rule: ${key}`;
      continue;
    }
    targetMap.set(key, parsedRule.value);
  }

  return {
    defaultParams:
      defaultMap.size > 0 ? Object.fromEntries(defaultMap) : undefined,
    overrideParams:
      overrideMap.size > 0 ? Object.fromEntries(overrideMap) : undefined,
    dropParams,
  };
}

function parseTypedBodyValue(
  rule: VirtualModelBodyRuleDraft,
  key: string,
):
  | { ok: true; value: GatewayVirtualModelJsonValue }
  | { ok: false; error: string } {
  switch (rule.valueType) {
    case "string": {
      if (rule.value.length === 0) {
        return { ok: false, error: `Enter a value for ${key}` };
      }
      return { ok: true, value: rule.value };
    }
    case "number": {
      const trimmed = rule.value.trim();
      if (!trimmed) {
        return { ok: false, error: `Enter a number for ${key}` };
      }
      const num = Number(trimmed);
      if (!Number.isFinite(num)) {
        return { ok: false, error: `Value for ${key} must be a valid number` };
      }
      return { ok: true, value: num };
    }
    case "boolean": {
      return { ok: true, value: rule.value !== "false" };
    }
    case "json": {
      const trimmed = rule.value.trim();
      if (!trimmed) {
        return { ok: false, error: `Enter a JSON value for ${key}` };
      }
      try {
        return {
          ok: true,
          value: JSON.parse(trimmed) as GatewayVirtualModelJsonValue,
        };
      } catch {
        return { ok: false, error: `Value for ${key} must be valid JSON` };
      }
    }
  }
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

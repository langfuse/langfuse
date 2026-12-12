import {
  GATEWAY_VIRTUAL_MODEL_FORBIDDEN_PARAM_KEYS,
  GATEWAY_VIRTUAL_MODEL_MAX_TIMEOUT_MS,
  GATEWAY_VIRTUAL_MODEL_MIN_TIMEOUT_MS,
  GATEWAY_VIRTUAL_MODEL_PARAM_KEY_PATTERN,
} from "@/src/features/ai-gateway/constants/gatewayVirtualModels";
import {
  type GatewayVirtualModelConfig,
  GatewayVirtualModelConfigSchema,
  type GatewayVirtualModelHeaderValue,
  type GatewayVirtualModelJsonValue,
} from "@/src/features/ai-gateway/types/gatewayVirtualModel";
import type {
  VirtualModelBodyRuleDraft,
  VirtualModelConfigDraft,
  VirtualModelHeaderRuleDraft,
} from "@/src/features/ai-gateway/components/GatewayVirtualModelDialogController/components/GatewayVirtualModelFormDialog/fns/emptyVirtualModelConfigDraft";

export type VirtualModelConfigDraftErrors = {
  body?: string;
  timeoutMs?: string;
  retries?: string;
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

  const { overrideParams, dropParams } = parseBodyRules(
    draft.bodyRules,
    errors,
  );
  const timeoutMs = parseOptionalTimeoutMs(draft.timeoutSecondsText, errors);
  const headers = parseHeaderRules(draft.headerRules, errors);

  const candidate: Record<string, unknown> = {
    ...(overrideParams ? { overrideParams } : {}),
    ...(dropParams.length > 0 ? { dropParams } : {}),
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    ...(draft.retries > 0 ? { retries: draft.retries } : {}),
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
    draft.timeoutSecondsText.trim().length > 0 ||
    draft.retries > 0
  );
}

function parseBodyRules(
  rules: readonly VirtualModelBodyRuleDraft[],
  errors: VirtualModelConfigDraftErrors,
): {
  overrideParams?: Record<string, GatewayVirtualModelJsonValue>;
  dropParams: string[];
} {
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
      GATEWAY_VIRTUAL_MODEL_FORBIDDEN_PARAM_KEYS.has(key) ||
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
    if (overrideMap.has(key)) {
      if (!errors.body) errors.body = `Duplicate parameter rule: ${key}`;
      continue;
    }
    overrideMap.set(key, parsedRule.value);
  }

  return {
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

function parseOptionalTimeoutMs(
  raw: string,
  errors: VirtualModelConfigDraftErrors,
): number | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (!/^\d+$/.test(trimmed)) {
    errors.timeoutMs = "Enter a whole number of seconds";
    return undefined;
  }
  const seconds = Number.parseInt(trimmed, 10);
  const minSeconds = GATEWAY_VIRTUAL_MODEL_MIN_TIMEOUT_MS / 1000;
  const maxSeconds = GATEWAY_VIRTUAL_MODEL_MAX_TIMEOUT_MS / 1000;
  if (seconds < minSeconds || seconds > maxSeconds) {
    errors.timeoutMs = `Timeout must be between ${minSeconds} and ${maxSeconds} s`;
    return undefined;
  }
  return seconds * 1000;
}

function parseHeaderRules(
  rules: readonly VirtualModelHeaderRuleDraft[],
  errors: VirtualModelConfigDraftErrors,
):
  | { set?: Record<string, GatewayVirtualModelHeaderValue>; remove?: string[] }
  | undefined {
  const setEntries: [string, GatewayVirtualModelHeaderValue][] = [];
  const seenSet = new Set<string>();
  const remove: string[] = [];

  for (const rule of rules) {
    const name = rule.name.trim();
    if (!name && !rule.value && !rule.hasStoredSecret) continue;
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
      if (rule.secret && !rule.hasStoredSecret && rule.value.length === 0) {
        if (!errors.headers) {
          errors.headers = `Enter a secret value for ${name}`;
        }
        continue;
      }
      seenSet.add(lower);
      setEntries.push([name, { secret: rule.secret, value: rule.value }]);
    } else {
      remove.push(name);
    }
  }

  const hasAny = setEntries.length > 0 || remove.length > 0;
  if (!hasAny) return undefined;

  return {
    ...(setEntries.length > 0 ? { set: Object.fromEntries(setEntries) } : {}),
    ...(remove.length > 0 ? { remove } : {}),
  };
}

function assignSchemaIssue(
  path: readonly PropertyKey[],
  message: string,
  errors: VirtualModelConfigDraftErrors,
) {
  const root = path[0];
  if ((root === "overrideParams" || root === "dropParams") && !errors.body) {
    errors.body = message;
  } else if (root === "timeoutMs" && !errors.timeoutMs) {
    errors.timeoutMs = message;
  } else if (root === "retries" && !errors.retries) {
    errors.retries = message;
  } else if (root === "headers" && !errors.headers) {
    errors.headers = message;
  }
}

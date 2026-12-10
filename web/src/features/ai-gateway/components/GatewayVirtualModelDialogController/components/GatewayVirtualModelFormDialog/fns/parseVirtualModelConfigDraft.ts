import { getVirtualModelHeaderError } from "@/src/features/ai-gateway/fns/virtualModels/getVirtualModelHeaderError";
import { normalizeVirtualModelConfig } from "@/src/features/ai-gateway/fns/virtualModels/normalizeVirtualModelConfig";
import {
  type GatewayVirtualModelConfig,
  GatewayVirtualModelConfigSchema,
  type GatewayVirtualModelJsonValue,
} from "@/src/features/ai-gateway/types/gatewayVirtualModel";
import type { VirtualModelConfigDraft } from "@/src/features/ai-gateway/components/GatewayVirtualModelDialogController/components/GatewayVirtualModelFormDialog/fns/emptyVirtualModelConfigDraft";

export type VirtualModelConfigDraftErrors = {
  defaultParams?: string;
  overrideParams?: string;
  dropParams?: string;
  timeoutMs?: string;
  ttftTimeoutMs?: string;
  retries?: string;
  fallbackStatusCodes?: string;
  setHeaders?: string;
  removeHeaders?: string;
  forwardHeaders?: string;
};

export type ParsedVirtualModelConfigDraft = {
  config: GatewayVirtualModelConfig | undefined;
  errors: VirtualModelConfigDraftErrors;
  hasErrors: boolean;
  configuredCount: number;
};

export function parseVirtualModelConfigDraft(
  draft: VirtualModelConfigDraft,
): ParsedVirtualModelConfigDraft {
  const errors: VirtualModelConfigDraftErrors = {};

  const defaultParams = parseJsonObjectField(
    draft.defaultParamsText,
    "defaultParams",
    errors,
  );
  const overrideParams = parseJsonObjectField(
    draft.overrideParamsText,
    "overrideParams",
    errors,
  );
  const dropParams = splitList(draft.dropParamsText);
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
  const retries = parseOptionalInteger(draft.retriesText, "retries", errors);
  const fallbackStatusCodes = parseStatusCodes(
    draft.fallbackStatusCodesText,
    errors,
  );
  const setHeaders = parseSetHeaders(draft.setHeaders, errors);
  const removeHeaders = splitList(draft.removeHeadersText);
  const forwardHeaders = splitList(draft.forwardHeadersText);

  const candidate: Record<string, unknown> = {
    ...(defaultParams ? { defaultParams } : {}),
    ...(overrideParams ? { overrideParams } : {}),
    ...(dropParams.length > 0 ? { dropParams } : {}),
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    ...(ttftTimeoutMs !== undefined ? { ttftTimeoutMs } : {}),
    ...(retries !== undefined ? { retries } : {}),
    ...(fallbackStatusCodes && fallbackStatusCodes.length > 0
      ? { fallbackStatusCodes }
      : {}),
    ...(setHeaders || removeHeaders.length > 0 || forwardHeaders.length > 0
      ? {
          headers: {
            ...(setHeaders ? { set: setHeaders } : {}),
            ...(removeHeaders.length > 0 ? { remove: removeHeaders } : {}),
            ...(forwardHeaders.length > 0 ? { forward: forwardHeaders } : {}),
          },
        }
      : {}),
  };

  const parsed = GatewayVirtualModelConfigSchema.safeParse(candidate);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      assignSchemaIssue(issue.path, issue.message, errors);
    }
  }

  const hasErrors = Object.values(errors).some(Boolean);
  const config =
    !hasErrors && parsed.success
      ? normalizeVirtualModelConfig(parsed.data)
      : undefined;

  const configuredCount = countConfiguredSections(draft);
  return { config, errors, hasErrors, configuredCount };
}

function parseJsonObjectField(
  raw: string,
  field: "defaultParams" | "overrideParams",
  errors: VirtualModelConfigDraftErrors,
): Record<string, GatewayVirtualModelJsonValue> | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    errors[field] = "Must be valid JSON";
    return undefined;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    errors[field] = 'Must be a JSON object (e.g. {"temperature": 0})';
    return undefined;
  }
  return parsed as Record<string, GatewayVirtualModelJsonValue>;
}

function parseOptionalInteger(
  raw: string,
  field: "timeoutMs" | "ttftTimeoutMs" | "retries",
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

function parseStatusCodes(
  raw: string,
  errors: VirtualModelConfigDraftErrors,
): number[] | undefined {
  const tokens = splitList(raw);
  if (tokens.length === 0) return undefined;
  const codes: number[] = [];
  for (const token of tokens) {
    if (!/^\d{3}$/.test(token)) {
      errors.fallbackStatusCodes = `Invalid HTTP status code: ${token}`;
      return undefined;
    }
    codes.push(Number.parseInt(token, 10));
  }
  return codes;
}

function parseSetHeaders(
  rows: VirtualModelConfigDraft["setHeaders"],
  errors: VirtualModelConfigDraftErrors,
): Record<string, string> | undefined {
  const nonEmpty = rows.filter(
    (row) => row.name.trim().length > 0 || row.value.length > 0,
  );
  if (nonEmpty.length === 0) return undefined;

  const result: Record<string, string> = {};
  const seen = new Set<string>();
  for (const row of nonEmpty) {
    const trimmedName = row.name.trim();
    const error = getVirtualModelHeaderError({
      name: trimmedName,
      value: row.value,
    });
    if (error) {
      errors.setHeaders = error;
      return undefined;
    }
    const lower = trimmedName.toLowerCase();
    if (seen.has(lower)) {
      errors.setHeaders = `Duplicate header name: ${trimmedName}`;
      return undefined;
    }
    seen.add(lower);
    result[lower] = row.value;
  }
  return result;
}

function splitList(raw: string): string[] {
  return raw
    .split(/[\n,]/)
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function assignSchemaIssue(
  path: readonly PropertyKey[],
  message: string,
  errors: VirtualModelConfigDraftErrors,
) {
  const root = path[0];
  if (root === "defaultParams" && !errors.defaultParams) {
    errors.defaultParams = message;
  } else if (root === "overrideParams" && !errors.overrideParams) {
    errors.overrideParams = message;
  } else if (root === "dropParams" && !errors.dropParams) {
    errors.dropParams = message;
  } else if (root === "timeoutMs" && !errors.timeoutMs) {
    errors.timeoutMs = message;
  } else if (root === "ttftTimeoutMs" && !errors.ttftTimeoutMs) {
    errors.ttftTimeoutMs = message;
  } else if (root === "retries" && !errors.retries) {
    errors.retries = message;
  } else if (root === "fallbackStatusCodes" && !errors.fallbackStatusCodes) {
    errors.fallbackStatusCodes = message;
  } else if (root === "headers") {
    const sub = path[1];
    if (sub === "set" && !errors.setHeaders) {
      errors.setHeaders = message;
    } else if (sub === "remove" && !errors.removeHeaders) {
      errors.removeHeaders = message;
    } else if (sub === "forward" && !errors.forwardHeaders) {
      errors.forwardHeaders = message;
    }
  }
}

function countConfiguredSections(draft: VirtualModelConfigDraft): number {
  let count = 0;
  if (draft.defaultParamsText.trim().length > 0) count += 1;
  if (draft.overrideParamsText.trim().length > 0) count += 1;
  if (draft.dropParamsText.trim().length > 0) count += 1;
  if (draft.timeoutMsText.trim().length > 0) count += 1;
  if (draft.ttftTimeoutMsText.trim().length > 0) count += 1;
  if (draft.retriesText.trim().length > 0) count += 1;
  if (draft.fallbackStatusCodesText.trim().length > 0) count += 1;
  if (
    draft.setHeaders.some(
      (row) => row.name.trim().length > 0 || row.value.length > 0,
    )
  ) {
    count += 1;
  }
  if (draft.removeHeadersText.trim().length > 0) count += 1;
  if (draft.forwardHeadersText.trim().length > 0) count += 1;
  return count;
}

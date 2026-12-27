import { JSONPath } from "jsonpath-plus";
import toPath from "lodash/toPath";
import type {
  FieldMappingConfig,
  SourceField,
  AddToDatasetMapping,
} from "./addToDatasetTypes";
import { parseJsonPrioritised } from "../../utils/json";
import { defineOwnValue } from "../../utils/objects";

type ObservationData = {
  input: unknown;
  output: unknown;
  metadata: unknown;
};

export type MappingError = {
  type: "json_path_miss" | "json_path_error";
  targetField: "input" | "expectedOutput" | "metadata";
  sourceField: SourceField;
  jsonPath: string;
  mappingKey: string | null;
  message: string;
};

export type JsonPathMissInfo = {
  sourceField: SourceField;
  jsonPath: string;
  mappingKey: string | null;
};

export type JsonPathErrorInfo = JsonPathMissInfo & { message: string };

export type FieldMappingResult = {
  value: unknown;
  misses: JsonPathMissInfo[];
  errors: JsonPathErrorInfo[];
};

/**
 * Test if a JSONPath is valid against the given data
 */
export function testJsonPath(props: { jsonPath: string; data: unknown }): {
  success: boolean;
  error?: string;
} {
  try {
    const parsed =
      typeof props.data === "string" ? JSON.parse(props.data) : props.data;
    JSONPath({ path: props.jsonPath, json: parsed });
    return { success: true };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Unknown error",
    };
  }
}

/**
 * Evaluate a JSONPath against the given data and return the result
 */
export function evaluateJsonPath(data: unknown, jsonPath: string): unknown {
  const parsed = typeof data === "string" ? parseJsonPrioritised(data) : data;
  const result = JSONPath({
    path: jsonPath,
    json: parsed as string | object,
    wrap: false,
    eval: false,
  });

  return result;
}

/**
 * Check if a value is a JSONPath (starts with $)
 */
export function isJsonPath(value: string): boolean {
  return value.startsWith("$");
}

const unsafeSegments = new Set(["__proto__", "constructor", "prototype"]);
const isArrayIndex = (key: string) =>
  /^(0|[1-9]\d*)$/.test(key) && Number(key) < 2 ** 32 - 1;

function setNestedValue(
  obj: Record<string, unknown>,
  path: string,
  value: unknown,
): void {
  // Bracket notation is only interpreted in dotted mapping keys.
  const keys = path.includes(".") ? toPath(path) : [path];
  if (keys.some((key) => unsafeSegments.has(key))) return;

  let current: object = obj;
  for (const [index, key] of keys.entries()) {
    if (Array.isArray(current) && !isArrayIndex(key)) return;
    if (index === keys.length - 1) {
      // Later entries may extend this value. Never write back into the observation.
      defineOwnValue(
        current,
        key,
        typeof value === "object" && value !== null
          ? structuredClone(value)
          : value,
      );
      return;
    }

    const child: unknown = Object.getOwnPropertyDescriptor(current, key)?.value;
    if (child !== null && typeof child === "object") {
      current = child;
    } else {
      const next = isArrayIndex(keys[index + 1]) ? [] : Object.create(null);
      defineOwnValue(current, key, next);
      current = next;
    }
  }
}

/**
 * Apply field mapping config to get the result for a single field
 */
export function applyFieldMappingConfig(props: {
  observation: ObservationData;
  config: FieldMappingConfig;
  defaultSourceField: SourceField;
}): FieldMappingResult {
  const { observation, config, defaultSourceField } = props;
  const misses: JsonPathMissInfo[] = [];
  const errors: JsonPathErrorInfo[] = [];

  const safeEvaluate = (
    sourceField: SourceField,
    jsonPath: string,
    mappingKey: string | null,
  ): { success: true; value: unknown } | { success: false } => {
    try {
      return {
        success: true,
        value: evaluateJsonPath(observation[sourceField], jsonPath),
      };
    } catch (error) {
      errors.push({
        sourceField,
        jsonPath,
        mappingKey,
        message: error instanceof Error ? error.message : "Invalid JSONPath",
      });
      return { success: false };
    }
  };

  const withValue = (value: unknown): FieldMappingResult => ({
    value,
    misses,
    errors,
  });

  switch (config.mode) {
    case "full":
      return withValue(observation[defaultSourceField]);

    case "none":
      // null is written as Prisma.DbNull
      return withValue(null);

    case "custom": {
      if (!config.custom) return withValue(observation[defaultSourceField]);

      if (config.custom.type === "root") {
        const rootConfig = config.custom.rootConfig;
        if (!rootConfig) return withValue(observation[defaultSourceField]);

        const evaluated = safeEvaluate(
          rootConfig.sourceField,
          rootConfig.jsonPath,
          null,
        );
        if (!evaluated.success) return withValue(undefined);
        if (evaluated.value === undefined) {
          misses.push({
            sourceField: rootConfig.sourceField,
            jsonPath: rootConfig.jsonPath,
            mappingKey: null,
          });
        }
        return withValue(evaluated.value);
      }

      if (config.custom.type === "keyValueMap") {
        const keyValueMapConfig = config.custom.keyValueMapConfig;
        if (!keyValueMapConfig || keyValueMapConfig.entries.length === 0) {
          return withValue(observation[defaultSourceField]);
        }

        const result: Record<string, unknown> = Object.create(null);
        for (const entry of keyValueMapConfig.entries) {
          if (!entry.value && entry.value !== "") continue;

          let resolvedValue: unknown;
          if (isJsonPath(entry.value)) {
            const evaluated = safeEvaluate(
              entry.sourceField,
              entry.value,
              entry.key,
            );
            if (!evaluated.success) {
              resolvedValue = undefined;
            } else {
              resolvedValue = evaluated.value;
              if (resolvedValue === undefined) {
                misses.push({
                  sourceField: entry.sourceField,
                  jsonPath: entry.value,
                  mappingKey: entry.key,
                });
              }
            }
          } else {
            resolvedValue = entry.value;
          }

          setNestedValue(result, entry.key, resolvedValue);
        }
        return withValue(result);
      }

      return withValue(observation[defaultSourceField]);
    }

    default:
      return withValue(observation[defaultSourceField]);
  }
}

/**
 * Apply the full mapping config to an observation and return the dataset item fields
 */
export function applyFullMapping(props: {
  observation: ObservationData;
  mapping: AddToDatasetMapping;
}): {
  input: unknown;
  expectedOutput: unknown;
  metadata: unknown;
  errors: MappingError[];
} {
  const { observation, mapping } = props;
  const errors: MappingError[] = [];

  const fields = [
    {
      key: "input" as const,
      config: mapping.input,
      defaultSourceField: "input" as const,
    },
    {
      key: "expectedOutput" as const,
      config: mapping.expectedOutput,
      defaultSourceField: "output" as const,
    },
    {
      key: "metadata" as const,
      config: mapping.metadata,
      defaultSourceField: "metadata" as const,
    },
  ];

  const results: Record<string, unknown> = {};

  for (const field of fields) {
    try {
      const result = applyFieldMappingConfig({
        observation,
        config: field.config,
        defaultSourceField: field.defaultSourceField,
      });
      results[field.key] = result.value;

      for (const miss of result.misses) {
        errors.push({
          type: "json_path_miss",
          targetField: field.key,
          sourceField: miss.sourceField,
          jsonPath: miss.jsonPath,
          mappingKey: miss.mappingKey,
          message: `JSONPath "${miss.jsonPath}" did not match any data in "${miss.sourceField}"${miss.mappingKey ? ` (key: "${miss.mappingKey}")` : ""}`,
        });
      }

      for (const err of result.errors) {
        errors.push({
          type: "json_path_error",
          targetField: field.key,
          sourceField: err.sourceField,
          jsonPath: err.jsonPath,
          mappingKey: err.mappingKey,
          message: `JSONPath evaluation error for "${field.key}"${err.mappingKey ? ` (key: "${err.mappingKey}")` : ""}: ${err.message}`,
        });
      }
    } catch (error) {
      // Isolate per-field faults so a throw from one mapping doesn't abort
      // the remaining fields on the same observation.
      errors.push({
        type: "json_path_error",
        targetField: field.key,
        sourceField: field.defaultSourceField,
        jsonPath: "",
        mappingKey: null,
        message: `JSONPath evaluation error for "${field.key}": ${error instanceof Error ? error.message : "Unknown error"}`,
      });
      results[field.key] = undefined;
    }
  }

  return {
    input: results.input,
    expectedOutput: results.expectedOutput,
    metadata: results.metadata,
    errors,
  };
}

/**
 * Generate autocomplete suggestions for JSONPaths based on the data structure
 */
export function generateJsonPathSuggestions(
  data: unknown,
  prefix = "$",
): string[] {
  const suggestions: string[] = [];

  if (data === null || data === undefined) {
    return suggestions;
  }

  if (typeof data === "object") {
    if (Array.isArray(data)) {
      // For arrays, suggest index access and wildcard
      suggestions.push(`${prefix}[0]`);
      suggestions.push(`${prefix}[*]`);
      // Also recurse into first element
      if (data.length > 0) {
        suggestions.push(
          ...generateJsonPathSuggestions(data[0], `${prefix}[0]`),
        );
      }
    } else {
      // For objects, suggest each key
      for (const [key, value] of Object.entries(
        data as Record<string, unknown>,
      )) {
        const childPath = `${prefix}.${key}`;
        suggestions.push(childPath);
        // Recurse into nested objects/arrays
        suggestions.push(...generateJsonPathSuggestions(value, childPath));
      }
    }
  }

  return suggestions;
}

import { StringParam, useQueryParams } from "use-query-params";
import { useCallback, useEffect, useMemo } from "react";
import useLocalStorage from "@/src/components/useLocalStorage";
import { isEnvironmentVisibleByDefault } from "@/src/utils/environmentFilter";

interface EnvironmentVisibility {
  [key: string]: boolean; // environment name -> isVisible
}

/**
 * `?environments=foo,bar` is the visible set when the param is present and
 * non-empty, so a shared link reproduces that selection. An absent or empty
 * param falls back to the per-project localStorage map and the `langfuse-*`
 * default-visibility rule.
 *
 * The empty environment name (the picker's "(empty)") is the token `\e`.
 * A blank query value means the param is absent, so that name cannot be a
 * blank segment. Backslash and comma are escaped so the token stays unambiguous.
 */
const EMPTY_ENVIRONMENT_TOKEN = "\\e";

function encodeEnvironmentName(name: string): string {
  if (name === "") return EMPTY_ENVIRONMENT_TOKEN;
  return name.replace(/\\/g, "\\\\").replace(/,/g, "\\,");
}

function encodeEnvironmentList(names: readonly string[]): string | undefined {
  if (names.length === 0) return undefined;
  return [...new Set(names)].sort().map(encodeEnvironmentName).join(",");
}

function decodeEnvironmentToken(token: string): string | null {
  if (token === EMPTY_ENVIRONMENT_TOKEN) return "";
  if (token.length === 0) return null;

  let decoded = "";
  let escaped = false;
  for (const char of token) {
    if (escaped) {
      decoded += char;
      escaped = false;
      continue;
    }
    if (char === "\\") {
      escaped = true;
      continue;
    }
    decoded += char;
  }
  if (escaped) decoded += "\\";
  return decoded;
}

function environmentsFromParam(
  value: string | null | undefined,
): string[] | null {
  if (!value) return null;

  const names: string[] = [];
  let token = "";
  let escaped = false;
  const pushToken = () => {
    const decoded = decodeEnvironmentToken(token.trim());
    token = "";
    if (decoded !== null) names.push(decoded);
  };

  for (const char of value) {
    if (escaped) {
      token += `\\${char}`;
      escaped = false;
      continue;
    }
    if (char === "\\") {
      escaped = true;
      continue;
    }
    if (char === ",") {
      pushToken();
      continue;
    }
    token += char;
  }
  if (escaped) token += "\\";
  pushToken();

  return names.length > 0 ? names : null;
}

export function useEnvironmentFilter(
  availableEnvironments: string[] | undefined,
  projectId: string,
) {
  const [visibilityMap, setVisibilityMap] =
    useLocalStorage<EnvironmentVisibility>(
      `langfuse-environment-visibility-${projectId}`,
      {},
    );

  // No default: an absent param must stay distinguishable from a selection.
  const [queryParams, setQueryParams] = useQueryParams({
    environments: StringParam,
  });

  const selectedEnvironments = useMemo(() => {
    const available = availableEnvironments ?? [];
    const fromUrl = environmentsFromParam(queryParams.environments);
    if (fromUrl) {
      const selected = new Set(fromUrl);
      return available.filter((env) => selected.has(env));
    }

    return available.filter(
      (env) => visibilityMap[env] ?? isEnvironmentVisibleByDefault(env),
    );
  }, [availableEnvironments, queryParams.environments, visibilityMap]);

  const handleSetVisibilityMap = useCallback(
    (environments: string[]) => {
      const selectedSet = new Set(environments);
      const available = availableEnvironments ?? [];

      const map = available.reduce((acc, env) => {
        acc[env] = selectedSet.has(env);
        return acc;
      }, {} as EnvironmentVisibility);
      setVisibilityMap(map);

      const listed = available.filter((env) => selectedSet.has(env));
      setQueryParams({
        environments: encodeEnvironmentList(listed),
      });
    },
    [availableEnvironments, setQueryParams, setVisibilityMap],
  );

  // Initialize or update visibility map when available environments change
  useEffect(() => {
    if (!availableEnvironments) return;

    // Create updated map with new environments
    const updatedMap = { ...visibilityMap };
    let hasChanges = false;

    availableEnvironments.forEach((env) => {
      // If environment doesn't exist in map, set default visibility
      // Environments prefixed with "langfuse-" are deselected by default
      if (updatedMap[env] === undefined) {
        updatedMap[env] = isEnvironmentVisibleByDefault(env);
        hasChanges = true;
      }
    });

    // Only update state if there were changes
    if (hasChanges) {
      setVisibilityMap(updatedMap);
    }
  }, [availableEnvironments, visibilityMap, setVisibilityMap]);

  return {
    selectedEnvironments,
    setSelectedEnvironments: handleSetVisibilityMap,
  };
}

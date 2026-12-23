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
 */
function environmentsFromParam(
  value: string | null | undefined,
): string[] | null {
  if (!value) return null;

  const names = value
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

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

      const listed = available.filter((env) => selectedSet.has(env)).sort();
      setQueryParams({
        environments: listed.length > 0 ? listed.join(",") : undefined,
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

import useLocalStorage from "@/src/components/useLocalStorage";
import { useEffect } from "react";
import { StringParam, useQueryParams } from "use-query-params";
import { isEnvironmentVisibleByDefault } from "@/src/utils/environmentFilter";

interface EnvironmentVisibility {
  [key: string]: boolean; // environment name -> isVisible
}

const ENVIRONMENTS_QUERY_PARAM = "environments";

/**
 * parseUrlEnvironments reads the shared `?environments=` selection.
 * Returns undefined when the param is absent or empty so callers can fall
 * back to the per-browser selection. Empty segments are kept: the empty
 * environment is a real option, so `production,` means both of them.
 */
function parseUrlEnvironments(value: string | undefined | null) {
  if (!value) return undefined;

  return new Set(value.split(",").map((environment) => environment.trim()));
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
  const [queryParams, setQueryParams] = useQueryParams({
    [ENVIRONMENTS_QUERY_PARAM]: StringParam,
  });
  const urlEnvironments = parseUrlEnvironments(
    queryParams[ENVIRONMENTS_QUERY_PARAM],
  );

  // A shared link wins over this browser's stored selection, but only when
  // at least one of its environments still exists. An all-stale link would
  // select nothing, and callers treat an empty selection as "no filter", so
  // it would show every environment instead of the linked ones.
  const urlSelectedEnvironments = urlEnvironments
    ? (availableEnvironments || []).filter((env) => urlEnvironments.has(env))
    : undefined;
  const visibleEnvironments =
    urlSelectedEnvironments && urlSelectedEnvironments.length > 0
      ? urlSelectedEnvironments
      : (availableEnvironments || []).filter(
          (env) => visibilityMap[env] ?? isEnvironmentVisibleByDefault(env),
        );

  const handleSetVisibilityMap = (environments: string[]) => {
    const selectedSet = new Set(environments);

    const map = (availableEnvironments || []).reduce((acc, env) => {
      acc[env] = selectedSet.has(env);
      return acc;
    }, {} as EnvironmentVisibility);
    setVisibilityMap(map);
    setQueryParams({
      [ENVIRONMENTS_QUERY_PARAM]:
        environments.length > 0
          ? [...environments].sort().join(",")
          : undefined,
    });
  };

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
    selectedEnvironments: visibleEnvironments,
    setSelectedEnvironments: handleSetVisibilityMap,
  };
}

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
 * back to the per-browser selection.
 */
function parseUrlEnvironments(value: string | undefined | null) {
  if (!value) return undefined;

  const environments = value
    .split(",")
    .map((environment) => environment.trim())
    .filter(Boolean);

  return environments.length > 0 ? new Set(environments) : undefined;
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

  const visibleEnvironments = (availableEnvironments || []).filter((env) => {
    // A shared link wins over this browser's stored selection; entries for
    // environments that no longer exist are dropped by the intersection.
    if (urlEnvironments) return urlEnvironments.has(env);
    return visibilityMap[env] ?? isEnvironmentVisibleByDefault(env);
  });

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

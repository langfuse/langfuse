import { buildSidebarFilterQueryStorageKey } from "@/src/features/filters/lib/persistedSidebarFilterQuery";

export function getLegacySessionFilterStorageKey(projectId: string) {
  return buildSidebarFilterQueryStorageKey({
    tableName: "session-events",
    contextId: projectId,
  });
}

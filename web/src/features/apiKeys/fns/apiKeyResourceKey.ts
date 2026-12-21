import { type ApiKeyResource } from "@/src/features/apiKeys/fns/apiKeyRoleDisabledReason";

/** apiKeyResourceKey is a stable string key for a resource, used as a select value. */
export function apiKeyResourceKey(resource: ApiKeyResource): string {
  if ("orgId" in resource) return `organization:${resource.orgId}`;
  return `project:${resource.projectId}`;
}

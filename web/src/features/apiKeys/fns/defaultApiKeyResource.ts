import { apiKeyResourceKey } from "@/src/features/apiKeys/fns/apiKeyResourceKey";
import {
  type ApiKeyResourceOption,
  type ApiKeyResourceOptions,
} from "@/src/features/apiKeys/fns/apiKeyResourceOptions";
import { type ApiKeyResource } from "@/src/features/apiKeys/fns/apiKeyRoleDisabledReason";

/** defaultApiKeyResource picks the preferred resource when enabled, else the first enabled option. */
export function defaultApiKeyResource(
  options: ApiKeyResourceOptions,
  preferred?: ApiKeyResource,
): ApiKeyResourceOption | undefined {
  const enabled = [options.organization, ...options.projects].filter(
    (option) => option.disabledReason === undefined,
  );
  const match = enabled.find(
    (option) =>
      preferred &&
      apiKeyResourceKey(option.resource) === apiKeyResourceKey(preferred),
  );
  return match ?? enabled[0];
}

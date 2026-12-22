// An empty value for these keys is a deliberate setting, not "unset".
const EMPTY_MEANS_DISABLED_ENV_KEYS = new Set([
  // Empty disables the in-app agent's docs MCP server.
  "LANGFUSE_IN_APP_AGENT_DOCS_MCP_URL",
]);

// https://github.com/t3-oss/t3-env/blob/e7e21095e00a477e37608783defda5a6a99586d0/packages/core/src/index.ts#L228
// unfortunately, we are not able to install t3-env in all our packaging as some rely on commonjs.
export const removeEmptyEnvVariables = (runtimeEnv: any) => {
  for (const [key, value] of Object.entries(runtimeEnv)) {
    if (value === "" && !EMPTY_MEANS_DISABLED_ENV_KEYS.has(key)) {
      delete runtimeEnv[key];
    }
  }
  return runtimeEnv;
};

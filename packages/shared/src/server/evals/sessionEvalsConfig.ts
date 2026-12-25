import { env } from "../../env";

/** Whether any project can pass the session evals gate: Langfuse Cloud with a non-empty allowlist. */
export function hasSessionEvalsProjects(): boolean {
  return (
    Boolean(env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION) &&
    env.LANGFUSE_SESSION_EVALS_ENABLED_PROJECT_IDS.length > 0
  );
}

/** Project gate for session evals: Langfuse Cloud only, and the project is on the deployment allowlist. */
export function isSessionEvalsProjectEnabled(projectId: string): boolean {
  return (
    hasSessionEvalsProjects() &&
    env.LANGFUSE_SESSION_EVALS_ENABLED_PROJECT_IDS.includes(projectId)
  );
}

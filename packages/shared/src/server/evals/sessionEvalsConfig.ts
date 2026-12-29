import { env } from "../../env";

/** Deployment gate for session evals: Langfuse Cloud only. */
export function isSessionEvalsEnabled(): boolean {
  return Boolean(env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION);
}

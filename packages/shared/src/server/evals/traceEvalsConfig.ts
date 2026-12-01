import { env } from "../../env";

/** Deployment gate for trace evals: Langfuse Cloud only. */
export function isTraceEvalsEnabled(): boolean {
  return Boolean(env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION);
}

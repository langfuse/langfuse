import { env } from "../../env";

/**
 * The implementation that writes a project's direct OTEL events: Rust when it
 * is the deployment default or the project is listed, TypeScript otherwise.
 */
export function otelDirectImplementation(projectId: string): "ts" | "rust" {
  const rust =
    env.LANGFUSE_OTEL_DIRECT_IMPLEMENTATION === "rust" ||
    env.LANGFUSE_OTEL_DIRECT_IMPLEMENTATION_RUST_PROJECT_IDS.includes(
      projectId,
    );
  return rust ? "rust" : "ts";
}

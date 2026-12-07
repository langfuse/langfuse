import { LangfuseClient } from "@langfuse/client";
import { LangfuseSpanProcessor } from "@langfuse/otel";
import { NodeTracerProvider } from "@opentelemetry/sdk-trace-node";
import {
  baseUrl,
  projectKeys,
  projectSlug,
  TELEMETRY_PROJECT,
  type Target,
} from "../config/targets.ts";

/**
 * Langfuse SDK wired to the target's telemetry project. Benchmark runs are
 * recorded there as datasets, dataset runs (experiments) and attempt traces,
 * strictly separate from the data project the agents query.
 */
export interface Telemetry {
  langfuse: LangfuseClient;
  shutdown: () => Promise<void>;
}

export function hasTelemetryProject(target: Target): boolean {
  return projectSlug(TELEMETRY_PROJECT) in target.projects;
}

export function createTelemetry(target: Target): Telemetry {
  const keys = projectKeys(target, TELEMETRY_PROJECT);
  const url = baseUrl(target);
  const processor = new LangfuseSpanProcessor({
    publicKey: keys.publicKey,
    secretKey: keys.secretKey,
    baseUrl: url,
  });
  const provider = new NodeTracerProvider({ spanProcessors: [processor] });
  // The SDK's experiment runner requires a registered global provider.
  provider.register();
  const langfuse = new LangfuseClient({
    publicKey: keys.publicKey,
    secretKey: keys.secretKey,
    baseUrl: url,
  });
  return {
    langfuse,
    shutdown: async () => {
      await langfuse.flush();
      await provider.forceFlush();
      await provider.shutdown();
    },
  };
}

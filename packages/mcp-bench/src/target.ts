import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { ensureDir, paths } from "./paths.ts";

/**
 * A target is one Langfuse instance and an organization API key on it, plus
 * the keys of the project that receives telemetry. `local` is written by
 * `up`; any other target is a hand-written `.mcp-bench/targets/<name>.env`:
 *
 *   LANGFUSE_HOST=https://...                  (as reached from this machine)
 *   LANGFUSE_INTERNAL_HOST=http://...          (optional: as reached from the
 *                                               local stack's Docker network)
 *   LANGFUSE_COMMIT=<sha>                      (optional, for the record)
 *   MCP_BENCH_ORG_PUBLIC_KEY=pk-lf-...         (organization API key: creates
 *   MCP_BENCH_ORG_SECRET_KEY=sk-lf-...          and deletes benchmark projects)
 *   MCP_BENCH_TELEMETRY_PUBLIC_KEY=pk-lf-...   (optional: project that gets a
 *   MCP_BENCH_TELEMETRY_SECRET_KEY=sk-lf-...    dataset run per bench job)
 */
const Keys = z.object({
  publicKey: z.string().startsWith("pk-"),
  secretKey: z.string().startsWith("sk-"),
});
export type ProjectKeys = z.infer<typeof Keys>;

const TargetSchema = z.object({
  name: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/),
  host: z.url(),
  internalHost: z.url().optional(),
  commit: z.string().optional(),
  orgKeys: Keys,
  telemetryKeys: Keys.optional(),
});
export type Target = z.infer<typeof TargetSchema>;

export function newProjectKeys(): ProjectKeys {
  return {
    publicKey: `pk-lf-${randomUUID()}`,
    secretKey: `sk-lf-${randomUUID()}`,
  };
}

export function targetFile(name: string): string {
  return join(paths.targets, `${name}.env`);
}

function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq < 0) continue;
    out[line.slice(0, eq).trim()] = line
      .slice(eq + 1)
      .trim()
      .replace(/^(["'])(.*)\1$/, "$2");
  }
  return out;
}

const keysFrom = (publicKey?: string, secretKey?: string) =>
  publicKey || secretKey ? { publicKey, secretKey } : undefined;

export function loadTarget(name: string): Target {
  const file = targetFile(name);
  if (!existsSync(file)) {
    throw new Error(
      `Target "${name}" not found at ${file}. ` +
        (name === "local"
          ? "Run `pnpm --filter @repo/mcp-bench run up` first."
          : "Create it (format in src/target.ts)."),
    );
  }
  const env = parseEnvFile(readFileSync(file, "utf8"));
  const parsed = TargetSchema.safeParse({
    name,
    host: env.LANGFUSE_HOST,
    internalHost: env.LANGFUSE_INTERNAL_HOST || undefined,
    commit: env.LANGFUSE_COMMIT || undefined,
    orgKeys: keysFrom(
      env.MCP_BENCH_ORG_PUBLIC_KEY,
      env.MCP_BENCH_ORG_SECRET_KEY,
    ),
    telemetryKeys: keysFrom(
      env.MCP_BENCH_TELEMETRY_PUBLIC_KEY,
      env.MCP_BENCH_TELEMETRY_SECRET_KEY,
    ),
  });
  if (!parsed.success) {
    throw new Error(
      `Invalid target "${name}" (${file}): ${z.prettifyError(parsed.error)}`,
    );
  }
  return parsed.data;
}

export function writeTarget(target: Target, header: string): string {
  const lines = [
    `# ${header}`,
    `LANGFUSE_HOST=${target.host}`,
    ...(target.internalHost
      ? [`LANGFUSE_INTERNAL_HOST=${target.internalHost}`]
      : []),
    ...(target.commit ? [`LANGFUSE_COMMIT=${target.commit}`] : []),
    `MCP_BENCH_ORG_PUBLIC_KEY=${target.orgKeys.publicKey}`,
    `MCP_BENCH_ORG_SECRET_KEY=${target.orgKeys.secretKey}`,
    ...(target.telemetryKeys
      ? [
          `MCP_BENCH_TELEMETRY_PUBLIC_KEY=${target.telemetryKeys.publicKey}`,
          `MCP_BENCH_TELEMETRY_SECRET_KEY=${target.telemetryKeys.secretKey}`,
        ]
      : []),
  ];
  ensureDir(paths.targets);
  const file = targetFile(target.name);
  writeFileSync(file, lines.join("\n") + "\n", { mode: 0o600 });
  return file;
}

/** Base URL for API and MCP calls from this machine. */
export function baseUrl(target: Target): string {
  return target.host.replace(/\/+$/, "");
}

export function basicAuth(keys: ProjectKeys): string {
  return (
    "Basic " +
    Buffer.from(`${keys.publicKey}:${keys.secretKey}`).toString("base64")
  );
}

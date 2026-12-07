import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { eeLicenseKey } from "./config/license.ts";
import { parseEnvFile, targetFile } from "./config/targets.ts";
import { ensureDir, paths, STATE_DIR } from "./paths.ts";

const COMPOSE_PROJECT = "mcp-bench";

export interface ComposeOptions {
  /** Build web and worker from this checkout instead of using released images. */
  build?: boolean;
  env?: Record<string, string>;
  quiet?: boolean;
}

function composeArgs(opts: ComposeOptions = {}): string[] {
  const files = [join(paths.stack, "compose.yml")];
  if (opts.build) files.push(join(paths.stack, "compose.build.yml"));
  return [
    "compose",
    "--project-name",
    COMPOSE_PROJECT,
    ...files.flatMap((f) => ["-f", f]),
  ];
}

/**
 * Environment compose needs on top of the caller's: the state mount, the
 * optional licence and the admin key `up` stored. Passed on every call so
 * that a later compose command does not see a changed service config.
 */
function composeEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  ensureDir(STATE_DIR);
  const license = eeLicenseKey();
  const local = existsSync(targetFile("local"))
    ? parseEnvFile(readFileSync(targetFile("local"), "utf8"))
    : {};
  return {
    ...process.env,
    MCP_BENCH_STATE_DIR: STATE_DIR,
    ...(license ? { LANGFUSE_EE_LICENSE_KEY: license } : {}),
    ...(local.MCP_BENCH_ADMIN_API_KEY
      ? { MCP_BENCH_ADMIN_API_KEY: local.MCP_BENCH_ADMIN_API_KEY }
      : {}),
    ...extra,
  };
}

export function compose(
  args: string[],
  opts: ComposeOptions = {},
): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn("docker", [...composeArgs(opts), ...args], {
      env: composeEnv(opts.env),
      stdio: opts.quiet ? ["ignore", "ignore", "inherit"] : "inherit",
    });
    child.on("error", reject);
    child.on("close", (code) => resolve(code ?? 1));
  });
}

export async function composeOrThrow(
  args: string[],
  opts: ComposeOptions = {},
): Promise<void> {
  const code = await compose(args, opts);
  if (code !== 0)
    throw new Error(
      `docker ${composeArgs(opts).join(" ")} ${args.join(" ")} exited with ${code}`,
    );
}

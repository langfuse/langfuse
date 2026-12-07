import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Root of this package (packages/mcp-bench). */
const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Repository root (two levels above the package). */
export const REPO_ROOT = resolve(PACKAGE_ROOT, "..", "..");

/**
 * Local state: generated targets, downloaded source data, seed fixtures and
 * results. Gitignored. `MCP_BENCH_HOME` relocates it (the bench container
 * mounts it at the same path).
 */
export const STATE_DIR = resolve(
  process.env.MCP_BENCH_HOME ?? join(PACKAGE_ROOT, ".mcp-bench"),
);

export const paths = {
  targets: join(STATE_DIR, "targets"),
  cache: join(STATE_DIR, "cache"),
  fixtures: join(STATE_DIR, "fixtures"),
  results: join(STATE_DIR, "results"),
  stack: join(PACKAGE_ROOT, "stack"),
  experiments: join(PACKAGE_ROOT, "experiments"),
};

export function ensureDir(dir: string): string {
  mkdirSync(dir, { recursive: true });
  return dir;
}

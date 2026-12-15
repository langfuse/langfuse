import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Root of this package (packages/mcp-bench). */
export const PACKAGE_ROOT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "..",
);

/** Repository root (two levels above the package). */
export const REPO_ROOT = resolve(PACKAGE_ROOT, "..", "..");

/** Local state (gitignored): targets and downloaded source data. */
const STATE_DIR = join(PACKAGE_ROOT, ".mcp-bench");

export const paths = {
  targets: join(STATE_DIR, "targets"),
  cache: join(STATE_DIR, "cache"),
  /** Compose files and Dockerfiles. */
  docker: join(PACKAGE_ROOT, "docker"),
  /** Committed Harbor setup: task template, job configs, plugin. */
  harbor: join(PACKAGE_ROOT, "harbor"),
  /** Generated Harbor tasks (gitignored). */
  build: join(PACKAGE_ROOT, "build"),
  /** Harbor job output (gitignored), shown by the viewer. */
  jobs: join(PACKAGE_ROOT, "jobs"),
  experiments: join(PACKAGE_ROOT, "experiments"),
};

export function ensureDir(dir: string): string {
  mkdirSync(dir, { recursive: true });
  return dir;
}

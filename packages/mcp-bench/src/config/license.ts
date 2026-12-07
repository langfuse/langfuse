import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { STATE_DIR } from "../paths.ts";
import { parseEnvFile } from "./targets.ts";

/** Gitignored file for local secrets of the benchmark (see `.env.example`). */
const LOCAL_ENV_FILE = join(STATE_DIR, ".env");

/**
 * Langfuse Enterprise licence key for the local stack, from the shell
 * environment or `.mcp-bench/.env`. With it, the stack's admin and
 * organization APIs work, so projects are created without restarting web.
 */
export function eeLicenseKey(): string | undefined {
  const fromShell = process.env.LANGFUSE_EE_LICENSE_KEY?.trim();
  if (fromShell) return fromShell;
  if (!existsSync(LOCAL_ENV_FILE)) return undefined;
  const value = parseEnvFile(
    readFileSync(LOCAL_ENV_FILE, "utf8"),
  ).LANGFUSE_EE_LICENSE_KEY?.trim();
  return value || undefined;
}

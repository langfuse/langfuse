import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import {
  loadTarget,
  parseEnvFile,
  TELEMETRY_PROJECT,
  targetFile,
  writeTarget,
  type ProjectKeys,
  type Target,
} from "../src/config/targets.ts";
import { z } from "zod";
import { eeLicenseKey } from "../src/config/license.ts";
import { fetchWithRetry, sleep } from "../src/http.ts";
import { REPO_ROOT } from "../src/paths.ts";
import { ensureProject } from "../src/seed/project.ts";
import { PublicApi } from "../src/seed/public-api.ts";
import { composeOrThrow } from "../src/stack.ts";

/**
 * The Langfuse repository's local-dev defaults (packages/shared/scripts/seeder):
 * the demo login, "Seed Org" and its "llm-app" project with the fixed seed keys.
 * The local stack uses the same values, so the usual dev login works on it.
 */
const DEMO = {
  orgId: "seed-org-id",
  orgName: "Seed Org",
  userEmail: "demo@langfuse.com",
  userName: "Demo User",
  userPassword: "password",
  project: {
    id: "7a88fb47-b4e2-43b8-a06c-a5ce950dc53a",
    name: "llm-app",
    keys: { publicKey: "pk-lf-1234567890", secretKey: "sk-lf-1234567890" },
  },
} as const;

const TELEMETRY_PROJECT_NAME = "mcp-bench-telemetry";

export interface StackSettings {
  build: boolean;
  port: number;
  imageTag?: string;
  /** ADMIN_API_KEY of langfuse-web; only effective with an Enterprise licence. */
  adminApiKey: string;
}

export interface UpOptions extends Omit<StackSettings, "adminApiKey"> {
  log: (msg: string) => void;
}

type OrgKeys = NonNullable<Target["orgKeys"]>;

export interface LocalProject {
  id: string;
  name: string;
  keys: ProjectKeys;
}

function hostFor(port: number): string {
  return `http://localhost:${port}`;
}

function composeEnv(stack: StackSettings): Record<string, string> {
  return {
    MCP_BENCH_WEB_PORT: String(stack.port),
    ...(stack.imageTag ? { LANGFUSE_IMAGE_TAG: stack.imageTag } : {}),
    MCP_BENCH_ADMIN_API_KEY: stack.adminApiKey,
  };
}

/** How `up` last started the local stack, as recorded in its target file. */
export function localStackSettings(): StackSettings {
  const file = targetFile("local");
  if (!existsSync(file))
    throw new Error(
      "No local stack. Run `pnpm --filter @repo/mcp-bench run up` first.",
    );
  const env = parseEnvFile(readFileSync(file, "utf8"));
  return {
    build: env.MCP_BENCH_STACK_LANGFUSE === "build",
    port: Number(new URL(env.LANGFUSE_HOST ?? hostFor(3100)).port || 3100),
    imageTag: env.MCP_BENCH_STACK_IMAGE_TAG || undefined,
    adminApiKey: env.MCP_BENCH_ADMIN_API_KEY ?? "",
  };
}

async function waitForHealth(url: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/api/public/health`, {
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await sleep(2000);
  }
  throw new Error(
    `Langfuse at ${url} did not become healthy within ${timeoutMs / 1000}s`,
  );
}

/**
 * Create (or keep) one project in the demo org on the local stack.
 *
 * Langfuse's headless init (LANGFUSE_INIT_*) upserts one org, project and API
 * key per web start and never removes anything, so web is restarted with that
 * project's init env. The demo user is created on the first start only.
 */
export async function initLocalProject(
  stack: StackSettings,
  project: LocalProject,
  log: (msg: string) => void,
): Promise<void> {
  log(`Ensuring project ${project.name} in ${DEMO.orgName}…`);
  await composeOrThrow(
    ["up", "-d", "--force-recreate", "--no-deps", "langfuse-web"],
    {
      build: stack.build,
      env: {
        ...composeEnv(stack),
        LANGFUSE_INIT_ORG_ID: DEMO.orgId,
        LANGFUSE_INIT_ORG_NAME: DEMO.orgName,
        LANGFUSE_INIT_PROJECT_ID: project.id,
        LANGFUSE_INIT_PROJECT_NAME: project.name,
        LANGFUSE_INIT_PROJECT_PUBLIC_KEY: project.keys.publicKey,
        LANGFUSE_INIT_PROJECT_SECRET_KEY: project.keys.secretKey,
        LANGFUSE_INIT_USER_EMAIL: DEMO.userEmail,
        LANGFUSE_INIT_USER_NAME: DEMO.userName,
        LANGFUSE_INIT_USER_PASSWORD: DEMO.userPassword,
      },
      quiet: true,
    },
  );
  const host = hostFor(stack.port);
  await waitForHealth(host, 300_000);
  const resolved = await new PublicApi(host, project.keys).project();
  if (resolved.id !== project.id)
    throw new Error(
      `Key for ${project.name} resolves to project ${resolved.id}`,
    );
}

/** Create an organization API key through the admin API (needs an Enterprise licence). */
async function createOrgKey(
  host: string,
  adminApiKey: string,
): Promise<OrgKeys> {
  const res = await fetchWithRetry(
    `${host}/api/admin/organizations/${DEMO.orgId}/apiKeys`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${adminApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ note: "mcp-bench" }),
    },
  );
  const text = await res.text();
  if (!res.ok)
    throw new Error(
      `Creating an organization API key failed (${res.status}): ${text.slice(0, 300)}. ` +
        "Check that LANGFUSE_EE_LICENSE_KEY is a valid Enterprise licence.",
    );
  return z
    .object({ publicKey: z.string(), secretKey: z.string() })
    .parse(JSON.parse(text));
}

async function orgKeysWork(host: string, keys: OrgKeys): Promise<boolean> {
  try {
    await new PublicApi(host, keys).orgProjects();
    return true;
  } catch {
    return false;
  }
}

/**
 * Bring up the local stack with the demo login, org and project, plus the
 * telemetry project in the same org. Experiment data projects are created by
 * `seed`. Keys are kept in `.mcp-bench/targets/local.env`.
 *
 * Web starts once with headless init for the demo setup. With an Enterprise
 * licence, `up` then creates an organization API key through the admin API
 * and every further project is created through the public API. Without one,
 * each further project costs a web restart with its own headless init.
 */
export async function up(opts: UpOptions): Promise<Target> {
  const { log } = opts;
  const host = hostFor(opts.port);
  const previousFile = existsSync(targetFile("local"))
    ? parseEnvFile(readFileSync(targetFile("local"), "utf8"))
    : undefined;
  const previous = previousFile ? loadTarget("local") : undefined;
  const stack: StackSettings = {
    build: opts.build,
    port: opts.port,
    imageTag: opts.imageTag,
    adminApiKey:
      previousFile?.MCP_BENCH_ADMIN_API_KEY ||
      `mcp-bench-admin-${randomBytes(16).toString("hex")}`,
  };
  const license = eeLicenseKey();

  const env = composeEnv(stack);
  log(
    opts.build
      ? "Building Langfuse web and worker from this checkout…"
      : "Starting Langfuse (released images)…",
  );
  await composeOrThrow(
    [
      "up",
      "-d",
      ...(opts.build ? ["--build"] : []),
      "--wait",
      "postgres",
      "clickhouse",
      "redis",
      "minio",
    ],
    { build: opts.build, env },
  );
  await composeOrThrow(["up", "-d", "langfuse-worker"], {
    build: opts.build,
    env,
  });
  await initLocalProject(stack, { ...DEMO.project }, log);

  let orgKeys: OrgKeys | undefined;
  if (license) {
    orgKeys =
      previous?.orgKeys && (await orgKeysWork(host, previous.orgKeys))
        ? previous.orgKeys
        : await createOrgKey(host, stack.adminApiKey);
    log(
      "Enterprise licence found: projects are created through the organization API key.",
    );
  }

  let commit: string | undefined;
  if (opts.build) {
    try {
      commit = execFileSync("git", ["rev-parse", "HEAD"], {
        cwd: REPO_ROOT,
        encoding: "utf8",
      }).trim();
    } catch {
      commit = undefined;
    }
  }
  const file = writeTarget(
    {
      name: "local",
      host,
      internalHost: "http://langfuse-web:3000",
      commit,
      // Projects created earlier on these volumes keep their keys.
      projects: { ...previous?.projects },
      orgKeys,
    },
    "Generated by `up`. Local-only credentials of the mcp-bench stack.",
    {
      MCP_BENCH_STACK_LANGFUSE: opts.build ? "build" : "release",
      ...(opts.imageTag ? { MCP_BENCH_STACK_IMAGE_TAG: opts.imageTag } : {}),
      MCP_BENCH_ADMIN_API_KEY: stack.adminApiKey,
      MCP_BENCH_UI_EMAIL: DEMO.userEmail,
      MCP_BENCH_UI_PASSWORD: DEMO.userPassword,
    },
  );
  const target = await ensureProject(
    loadTarget("local"),
    TELEMETRY_PROJECT_NAME,
    log,
    TELEMETRY_PROJECT,
  );
  log(
    `Langfuse is up at ${host}. Log in as ${DEMO.userEmail} / ${DEMO.userPassword} (org ${DEMO.orgName}).\n` +
      `Projects: ${DEMO.project.name} (${DEMO.project.keys.publicKey} / ${DEMO.project.keys.secretKey}), ${TELEMETRY_PROJECT_NAME}.\n` +
      `Target written to ${file}`,
  );
  return target;
}

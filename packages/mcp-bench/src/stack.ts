import { execFileSync, spawn } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { LangfuseSession } from "./halo/runHalo.ts";
import { fetchWithRetry, sleep } from "./http.ts";
import { paths, REPO_ROOT } from "./paths.ts";
import { PublicApi } from "./seed/public-api.ts";
import {
  loadTarget,
  targetFile,
  writeTarget,
  type ProjectKeys,
  type Target,
} from "./target.ts";

/**
 * The local stack: the repository's docker-compose.yml with
 * compose.yml on top (and compose.build.yml for `--build`), as
 * its own compose project.
 */
const COMPOSE_PROJECT = "mcp-bench";
/** Docker network of the local stack; trial agent containers join it to reach langfuse-web. */
export const STACK_NETWORK = `${COMPOSE_PROJECT}_default`;
const INTERNAL_HOST = "http://langfuse-web:3000";

/**
 * Fixed local-only values. Langfuse unlocks Enterprise features (the admin
 * and organization APIs) by the licence key's prefix, as in the repository's
 * own tests. The stack listens on 127.0.0.1 only.
 */
const LOCAL = {
  licenceKey: "langfuse_ee_mcp_bench_local",
  adminApiKey: "mcp-bench-local-admin-api-key",
  org: { id: "mcp-bench", name: "mcp-bench" },
  user: {
    email: "demo@langfuse.com",
    name: "Demo User",
    password: "password",
  },
  /** Created by headless init; gets a dataset run per bench job. */
  telemetry: {
    id: "mcp-bench-telemetry",
    name: "mcp-bench-telemetry",
    keys: {
      publicKey: "pk-lf-mcp-bench-telemetry",
      secretKey: "sk-lf-mcp-bench-telemetry",
    },
  },
} as const;

/** Shell vars the docker CLI itself needs; others could fill the compose. */
const DOCKER_CLI_ENV = [
  "PATH",
  "HOME",
  "USER",
  "TMPDIR",
  "DOCKER_HOST",
  "DOCKER_CONTEXT",
  "DOCKER_CONFIG",
  "DOCKER_CERT_PATH",
  "DOCKER_TLS_VERIFY",
];

/** Default model of Halo on the stack; matches the Claude Code job's model. */
const HALO_MODEL = "claude-sonnet-5-5";

const haloModel = () => process.env.MCP_BENCH_HALO_MODEL || HALO_MODEL;

/**
 * Halo's model credentials, read like Claude Code reads them:
 * ANTHROPIC_AUTH_TOKEN (sent as a bearer token) or ANTHROPIC_API_KEY, and
 * ANTHROPIC_BASE_URL for a custom endpoint.
 */
function haloModelEnv(): NodeJS.ProcessEnv {
  const { ANTHROPIC_AUTH_TOKEN, ANTHROPIC_API_KEY, ANTHROPIC_BASE_URL } =
    process.env;
  const key = ANTHROPIC_AUTH_TOKEN || ANTHROPIC_API_KEY;
  if (!key) return {};
  return {
    LANGFUSE_AI_PROVIDER: "anthropic",
    LANGFUSE_AI_MODEL: haloModel(),
    LANGFUSE_AI_API_KEY: key,
    ...(ANTHROPIC_AUTH_TOKEN
      ? {
          LANGFUSE_AI_EXTRA_HEADERS: JSON.stringify({
            Authorization: `Bearer ${ANTHROPIC_AUTH_TOKEN}`,
          }),
        }
      : {}),
    ...(ANTHROPIC_BASE_URL ? { LANGFUSE_AI_BASE_URL: ANTHROPIC_BASE_URL } : {}),
  };
}

/**
 * Halo in the stack's web and worker. The worker calls the MCP endpoint by
 * its internal host; LANGFUSE_MCP_ALLOWED_HOSTS already lets it in. Halo's
 * code sandbox stays off, as no other agent has one.
 */
function haloEnv(): NodeJS.ProcessEnv {
  return {
    LANGFUSE_IN_APP_AGENT_ENABLED: "true",
    LANGFUSE_MCP_BASE_URL: INTERNAL_HOST,
    // Halo's own traces go to the telemetry project, never a seeded one.
    MCP_BENCH_HALO_TRACES_PROJECT_ID: LOCAL.telemetry.id,
    // Every trial runs Halo as the demo user; the defaults (5 per user, 20
    // per org) would refuse runs above that many concurrent trials.
    LANGFUSE_IN_APP_AGENT_MAX_ACTIVE_RUNS_PER_USER: "50",
    LANGFUSE_IN_APP_AGENT_MAX_ACTIVE_RUNS_PER_ORG: "50",
    // The worker runs 5 at once by default; queued runs time out after 5 minutes.
    LANGFUSE_IN_APP_AGENT_RUN_QUEUE_PROCESSING_CONCURRENCY: "50",
    ...haloModelEnv(),
  };
}

function stackEnv(port: number, imageTag?: string): NodeJS.ProcessEnv {
  const cli = Object.fromEntries(
    DOCKER_CLI_ENV.flatMap((name) =>
      process.env[name] ? [[name, process.env[name]]] : [],
    ),
  );
  return {
    ...cli,
    ...haloEnv(),
    MCP_BENCH_REPO_ROOT: REPO_ROOT,
    MCP_BENCH_WEB_PORT: String(port),
    ...(imageTag ? { LANGFUSE_IMAGE_TAG: imageTag } : {}),
    MCP_BENCH_EE_LICENSE_KEY: LOCAL.licenceKey,
    MCP_BENCH_ADMIN_API_KEY: LOCAL.adminApiKey,
    NEXTAUTH_URL: `http://localhost:${port}`,
    TELEMETRY_ENABLED: "false",
    // Trial agent containers reach the MCP endpoint as http://langfuse-web:3000.
    LANGFUSE_MCP_ALLOWED_HOSTS: "langfuse-web",
    LANGFUSE_INIT_ORG_ID: LOCAL.org.id,
    LANGFUSE_INIT_ORG_NAME: LOCAL.org.name,
    LANGFUSE_INIT_PROJECT_ID: LOCAL.telemetry.id,
    LANGFUSE_INIT_PROJECT_NAME: LOCAL.telemetry.name,
    LANGFUSE_INIT_PROJECT_PUBLIC_KEY: LOCAL.telemetry.keys.publicKey,
    LANGFUSE_INIT_PROJECT_SECRET_KEY: LOCAL.telemetry.keys.secretKey,
    LANGFUSE_INIT_USER_EMAIL: LOCAL.user.email,
    LANGFUSE_INIT_USER_NAME: LOCAL.user.name,
    LANGFUSE_INIT_USER_PASSWORD: LOCAL.user.password,
  };
}

function compose(
  args: string[],
  opts: {
    build?: boolean;
    port?: number;
    imageTag?: string;
  } = {},
): Promise<void> {
  const files = [
    join(REPO_ROOT, "docker-compose.yml"),
    join(paths.docker, "compose.yml"),
    ...(opts.build ? [join(paths.docker, "compose.build.yml")] : []),
  ];
  const argv = [
    "compose",
    "--project-name",
    COMPOSE_PROJECT,
    "--env-file",
    join(paths.docker, "stack.env"),
    ...files.flatMap((f) => ["-f", f]),
    ...args,
  ];
  return new Promise((resolve, reject) => {
    const child = spawn("docker", argv, {
      env: stackEnv(opts.port ?? 3100, opts.imageTag),
      stdio: "inherit",
    });
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0
        ? resolve()
        : reject(new Error(`docker ${argv.join(" ")} exited with ${code}`)),
    );
  });
}

/** Stop the stack; with `volumes`, delete its data and its target file too. */
export async function down(opts: { volumes: boolean }): Promise<void> {
  await compose(["down", ...(opts.volumes ? ["--volumes"] : [])]);
  if (opts.volumes) rmSync(targetFile("local"), { force: true });
}

async function waitFor(
  check: () => Promise<boolean>,
  timeoutMs: number,
  what: string,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check().catch(() => false)) return;
    await sleep(2000);
  }
  throw new Error(`Timed out after ${timeoutMs / 1000}s waiting for ${what}`);
}

/** Create an organization API key in the local org through the admin API. */
async function createOrgKey(host: string): Promise<ProjectKeys> {
  const res = await fetchWithRetry(
    `${host}/api/admin/organizations/${LOCAL.org.id}/apiKeys`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${LOCAL.adminApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ note: "mcp-bench" }),
    },
  );
  const text = await res.text();
  if (!res.ok)
    throw new Error(
      `Creating an organization API key failed (${res.status}): ${text.slice(0, 300)}`,
    );
  return z
    .object({ publicKey: z.string(), secretKey: z.string() })
    .parse(JSON.parse(text));
}

/**
 * Halo needs AI features on for the organization. Headless init has no
 * setting for it, so the demo user turns them on as in organization settings.
 */
async function enableAiFeatures(host: string): Promise<void> {
  const session = new LangfuseSession(host);
  await session.signIn(LOCAL.user.email, LOCAL.user.password);
  await session.trpc(
    "organizations.update",
    { orgId: LOCAL.org.id, aiFeaturesEnabled: true },
    "mutation",
  );
}

/**
 * What the halo job's agent needs to run Halo on a seeded project of the
 * local stack: the stack as trial containers reach it, and the demo user.
 */
export function haloTrialEnv(projectId: string): Record<string, string> {
  return {
    HALO_HOST: INTERNAL_HOST,
    HALO_EMAIL: LOCAL.user.email,
    HALO_PASSWORD: LOCAL.user.password,
    HALO_PROJECT_ID: projectId,
    // Read access to Halo's traces, for each run's tokens and cost.
    HALO_TRACES_PUBLIC_KEY: LOCAL.telemetry.keys.publicKey,
    HALO_TRACES_SECRET_KEY: LOCAL.telemetry.keys.secretKey,
  };
}

/**
 * Start the local stack and write `.mcp-bench/targets/local.env`. Web starts
 * once; headless init (LANGFUSE_INIT_*) creates the login, the org and the
 * telemetry project. The organization API key that creates every other
 * project comes from the admin API and is reused while it works.
 */
export async function up(opts: {
  /** Build web and worker from this checkout instead of using released images. */
  build: boolean;
  imageTag?: string;
  port: number;
  log: (msg: string) => void;
}): Promise<Target> {
  const { log } = opts;
  const host = `http://localhost:${opts.port}`;
  log(
    opts.build
      ? "Building Langfuse web and worker from this checkout…"
      : `Starting Langfuse (released images, tag ${opts.imageTag ?? "4"})…`,
  );
  await compose(
    [
      "up",
      "--detach",
      ...(opts.build ? ["--build"] : []),
      "langfuse-web",
      "langfuse-worker",
    ],
    opts,
  );
  // Headless init runs while web starts; the telemetry key works once it is done.
  await waitFor(
    () => new PublicApi(host, LOCAL.telemetry.keys).project().then(() => true),
    300_000,
    `Langfuse at ${host}`,
  );

  const previous = existsSync(targetFile("local"))
    ? loadTarget("local")
    : undefined;
  const reusable =
    previous &&
    (await new PublicApi(host, previous.orgKeys)
      .orgProjects()
      .then(() => true)
      .catch(() => false));
  const orgKeys = reusable ? previous.orgKeys : await createOrgKey(host);

  const target: Target = {
    name: "local",
    host,
    internalHost: INTERNAL_HOST,
    commit: opts.build
      ? execFileSync("git", ["rev-parse", "HEAD"], {
          cwd: REPO_ROOT,
          encoding: "utf8",
        }).trim()
      : undefined,
    orgKeys,
    telemetryKeys: LOCAL.telemetry.keys,
  };
  writeTarget(
    target,
    "Written by `up`: local-only credentials of the mcp-bench stack.",
  );
  await enableAiFeatures(host);
  if (haloModelEnv().LANGFUSE_AI_MODEL) {
    const baseUrl = process.env.ANTHROPIC_BASE_URL;
    log(`Halo is on with ${haloModel()}${baseUrl ? ` at ${baseUrl}` : ""}.`);
  } else {
    log(
      "Halo has no model: set ANTHROPIC_AUTH_TOKEN or ANTHROPIC_API_KEY and run `up` again to use the halo job.",
    );
  }
  log(
    `Langfuse is up at ${host}: log in as ${LOCAL.user.email} / ${LOCAL.user.password}.`,
  );
  return target;
}

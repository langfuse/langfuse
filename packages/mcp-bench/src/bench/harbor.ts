import { spawn, type StdioOptions } from "node:child_process";
import { join } from "node:path";
import { ensureDir, PACKAGE_ROOT, paths } from "../paths.ts";

const RUNTIME_IMAGE = "mcp-bench/runtime:local";
const HARBOR_IMAGE = "mcp-bench/harbor:local";
const DOCKER_SOCKET = "/var/run/docker.sock";
const VIEWER_CONTAINER = "mcp-bench-harbor-view";

function stdioFor(opts: { quiet?: boolean; silent?: boolean }): StdioOptions {
  if (opts.silent) return "ignore";
  // Quiet: drop stdout (image and container ids), keep errors.
  if (opts.quiet) return ["ignore", "ignore", "inherit"];
  return "inherit";
}

function docker(
  args: string[],
  opts: { quiet?: boolean; silent?: boolean; env?: NodeJS.ProcessEnv } = {},
): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn("docker", args, {
      env: opts.env ?? process.env,
      stdio: stdioFor(opts),
    });
    child.on("error", reject);
    child.on("close", (code) => resolve(code ?? 1));
  });
}

async function build(
  image: string,
  dockerfile: string,
  context: string,
  log: (msg: string) => void,
): Promise<void> {
  log(`Building ${image}…`);
  const code = await docker(
    [
      "build",
      "--quiet",
      "--tag",
      image,
      "--file",
      join(paths.docker, dockerfile),
      context,
    ],
    { quiet: true },
  );
  if (code !== 0)
    throw new Error(`docker build of ${image} exited with ${code}`);
}

/**
 * The images a bench run needs: the runtime (the verifier) and
 * Harbor with the Langfuse plugin, pinned in docker/harbor.Dockerfile.
 */
export async function buildImages(log: (msg: string) => void): Promise<void> {
  await build(RUNTIME_IMAGE, "runtime.Dockerfile", PACKAGE_ROOT, log);
  await build(HARBOR_IMAGE, "harbor.Dockerfile", paths.docker, log);
}

/** Group of the Docker socket as containers see it (differs from the host's on Docker Desktop). */
function socketGroup(): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "docker",
      [
        "run",
        "--rm",
        "--entrypoint",
        "stat",
        "-v",
        `${DOCKER_SOCKET}:${DOCKER_SOCKET}`,
        HARBOR_IMAGE,
        "-c",
        "%g",
        DOCKER_SOCKET,
      ],
      { stdio: ["ignore", "pipe", "inherit"] },
    );
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0
        ? resolve(out.trim())
        : reject(
            new Error(`Could not read the Docker socket's group (${code})`),
          ),
    );
  });
}

/**
 * Run Harbor as the host user, so job files in the package belong to them,
 * with the Docker socket's group, so it can start trial containers.
 */
async function hostUserArgs(): Promise<string[]> {
  const uid = process.getuid?.();
  const gid = process.getgid?.();
  if (uid === undefined || gid === undefined) return [];
  return ["--user", `${uid}:${gid}`, "--group-add", await socketGroup()];
}

/**
 * Run a Harbor command in the Harbor image. The container gets the host's
 * Docker socket and this package at its host path: Harbor starts trial
 * containers on the host's Docker and bind-mounts trial directories by path,
 * so every path passed to it must be absolute and inside the package.
 */
export async function harbor(opts: {
  args: string[];
  /** Variables Harbor needs, passed by name so values stay out of argv. */
  env: Record<string, string>;
  network?: string;
}): Promise<number> {
  return docker(
    [
      "run",
      "--rm",
      ...(process.stdout.isTTY ? ["-t"] : []),
      "-v",
      `${DOCKER_SOCKET}:${DOCKER_SOCKET}`,
      "-v",
      `${PACKAGE_ROOT}:${PACKAGE_ROOT}`,
      "-w",
      PACKAGE_ROOT,
      ...(await hostUserArgs()),
      ...(opts.network ? ["--network", opts.network] : []),
      ...Object.keys(opts.env).flatMap((name) => ["-e", name]),
      HARBOR_IMAGE,
      ...opts.args,
    ],
    { env: { ...process.env, ...opts.env } },
  );
}

/**
 * Start Harbor's trial viewer on the jobs directory in the background. It
 * reads the directory on each request, so jobs show up while they run.
 */
export async function startViewer(
  port: number,
  log: (msg: string) => void,
): Promise<void> {
  await build(HARBOR_IMAGE, "harbor.Dockerfile", paths.docker, log);
  ensureDir(paths.jobs);
  await stopViewer();
  const code = await docker(
    [
      "run",
      "--detach",
      "--name",
      VIEWER_CONTAINER,
      "--restart",
      "unless-stopped",
      "-v",
      `${PACKAGE_ROOT}:${PACKAGE_ROOT}`,
      "-p",
      `127.0.0.1:${port}:${port}`,
      HARBOR_IMAGE,
      "view",
      paths.jobs,
      "--host",
      "0.0.0.0",
      "--port",
      String(port),
    ],
    { quiet: true },
  );
  if (code !== 0)
    throw new Error(`Starting the Harbor viewer exited with ${code}`);
  log(`Harbor viewer: http://localhost:${port}`);
}

export async function stopViewer(): Promise<void> {
  await docker(["rm", "--force", VIEWER_CONTAINER], { silent: true }).catch(
    () => 0,
  );
}

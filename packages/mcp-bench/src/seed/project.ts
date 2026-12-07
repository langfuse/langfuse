import {
  baseUrl,
  loadTarget,
  newProjectKeys,
  projectSlug,
  saveProjectKeys,
  targetFile,
  type ProjectKeys,
  type Target,
} from "../config/targets.ts";
import { PublicApi } from "./public-api.ts";

async function keysWork(target: Target, keys: ProjectKeys): Promise<boolean> {
  try {
    await new PublicApi(baseUrl(target), keys).project();
    return true;
  } catch {
    return false;
  }
}

/** How missing projects get created on a target. */
export function projectCreationMode(
  target: Target,
): "org-key" | "headless-init" | "manual" {
  if (target.orgKeys) return "org-key";
  return target.name === "local" ? "headless-init" : "manual";
}

const NO_LICENSE_HINT =
  "No Enterprise licence, so new projects are created by restarting langfuse-web with headless init. " +
  "Set LANGFUSE_EE_LICENSE_KEY in your shell or .mcp-bench/.env and rerun `up` to create them through the API instead.";

/** Find or create the project with the target's organization key and register new keys on it. */
async function createWithOrgKey(
  target: Target,
  name: string,
  saveAs: string,
  log: (msg: string) => void,
): Promise<void> {
  const org = new PublicApi(baseUrl(target), target.orgKeys!);
  let project = (await org.orgProjects()).find((p) => p.name === name);
  if (!project) {
    log(`Creating project ${name} on ${target.host}…`);
    project = await org.createProject(name);
  }
  const keys = newProjectKeys();
  await org.createProjectApiKey(project.id, keys);
  saveProjectKeys(target.name, saveAs, { ...keys, projectId: project.id });
  log(`Added keys for ${name} (${project.id}) to ${targetFile(target.name)}.`);
}

/**
 * Make sure the target has a project named `name` and working keys for it,
 * stored under `saveAs` (default: the name) in the target file.
 *
 * - With an organization API key (MCP_BENCH_ORG_*): created through the public
 *   API. `up` sets this up for local when an Enterprise licence is available.
 * - local without one: created in the demo org through headless init, which
 *   restarts langfuse-web.
 * - any other target without one: fails and says what to add.
 * Returns the reloaded target.
 */
export async function ensureProject(
  target: Target,
  name: string,
  log: (msg: string) => void,
  saveAs: string = name,
): Promise<Target> {
  const existing = target.projects[projectSlug(saveAs)];
  if (existing && (await keysWork(target, existing))) return target;

  switch (projectCreationMode(target)) {
    case "org-key":
      await createWithOrgKey(target, name, saveAs, log);
      return loadTarget(target.name);
    case "headless-init": {
      log(NO_LICENSE_HINT);
      const { initLocalProject, localStackSettings } =
        await import("../../stack/bootstrap.ts");
      // Reuse stored keys (headless init registers them again after a reset).
      const keys = existing ?? newProjectKeys();
      await initLocalProject(
        localStackSettings(),
        {
          id: name,
          name,
          keys: { publicKey: keys.publicKey, secretKey: keys.secretKey },
        },
        log,
      );
      saveProjectKeys("local", saveAs, { ...keys, projectId: name });
      return loadTarget("local");
    }
    case "manual":
      throw new Error(
        existing
          ? `The keys for project "${name}" in ${targetFile(target.name)} are rejected by ${target.host}. Fix or remove them.`
          : `Target "${target.name}" has no keys for the project "${name}". ` +
              `Create a project named "${name}" in ${target.host}, then add its keys to ${targetFile(target.name)}:\n` +
              `  MCP_BENCH_PROJECT_${projectSlug(saveAs)}_PUBLIC_KEY=pk-lf-...\n` +
              `  MCP_BENCH_PROJECT_${projectSlug(saveAs)}_SECRET_KEY=sk-lf-...\n` +
              `Or add an organization API key (MCP_BENCH_ORG_PUBLIC_KEY / MCP_BENCH_ORG_SECRET_KEY) and seed creates it.`,
      );
  }
}

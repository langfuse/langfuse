import { lstat, realpath } from "node:fs/promises";
import path from "node:path";

/**
 * Resolves a requested path to an absolute path below `root`. Rejects paths
 * that leave `root`, either by their text or by following a symlink.
 */
export async function resolveWorkspacePath(root: string, requestPath: string) {
  const resolved = path.resolve(root, requestPath);
  const escapeError = new Error(
    `Sandbox path escapes workspace: ${requestPath}`,
  );
  if (!isWithin(root, resolved)) {
    throw escapeError;
  }

  // The target may not exist yet, so check its closest existing ancestor.
  const realRoot = await realpath(root);
  for (let current = resolved; ; current = path.dirname(current)) {
    const real = await ignoreMissing(realpath(current));
    if (real !== undefined) {
      if (!isWithin(realRoot, real)) {
        throw escapeError;
      }
      return resolved;
    }

    // An entry without a real path is a dangling symlink. Writing to it would
    // create its target, wherever that is.
    if ((await ignoreMissing(lstat(current))) !== undefined) {
      throw escapeError;
    }
  }
}

function isWithin(root: string, candidate: string) {
  return candidate === root || candidate.startsWith(`${root}${path.sep}`);
}

async function ignoreMissing<T>(result: Promise<T>): Promise<T | undefined> {
  try {
    return await result;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

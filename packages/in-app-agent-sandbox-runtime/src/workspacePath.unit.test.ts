import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { resolveWorkspacePath } from "./workspacePath.js";

describe("resolveWorkspacePath", () => {
  let base: string;
  let root: string;

  beforeEach(async () => {
    base = await mkdtemp(path.join(tmpdir(), "workspace-path-"));
    root = path.join(base, "workspace");
    await mkdir(path.join(root, "data"), { recursive: true });
    await mkdir(path.join(base, "outside"));
    await writeFile(path.join(base, "outside", "secret.txt"), "secret");
  });

  afterEach(async () => {
    await rm(base, { recursive: true, force: true });
  });

  it("resolves existing and new paths, and symlinks that stay inside", async () => {
    await symlink(path.join(root, "data"), path.join(root, "inside"));

    for (const requested of ["data", "new/dir/file.txt", "inside/file.txt"]) {
      expect(await resolveWorkspacePath(root, requested)).toBe(
        path.join(root, requested),
      );
    }
    expect(await resolveWorkspacePath(root, root)).toBe(root);
  });

  it("rejects paths that leave the workspace", async () => {
    await symlink(
      path.join(base, "outside", "secret.txt"),
      path.join(root, "file-link"),
    );
    await symlink(path.join(base, "outside"), path.join(root, "dir-link"));
    await symlink(
      path.join(base, "outside", "missing.txt"),
      path.join(root, "dangling-link"),
    );

    for (const requested of [
      "../outside/secret.txt",
      path.join(base, "outside", "secret.txt"),
      "file-link",
      "dir-link/secret.txt",
      "dir-link/new/file.txt",
      "dangling-link",
    ]) {
      await expect(resolveWorkspacePath(root, requested)).rejects.toThrow(
        "Sandbox path escapes workspace",
      );
    }
  });
});

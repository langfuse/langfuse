import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

test("reports the highest eligible stable release and governing workspace settings at the replay time", (t) => {
  const root = mkdtempSync(join(tmpdir(), "pnpm-age-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const project of [".", "web", "worker", "ee", "ai-gateway"]) {
    mkdirSync(join(root, project), { recursive: true });
    const manifest =
      project === "ai-gateway" ? { dependencies: { lib: "catalog:" } } : {};
    writeFileSync(
      join(root, project, "package.json"),
      JSON.stringify(manifest),
    );
  }
  writeFileSync(
    join(root, "pnpm-workspace.yaml"),
    [
      "minimumReleaseAge: 1440",
      'referenceTime: "2020-02-01T00:00:00Z"',
      "catalog:",
      '  lib: "2.10.0"',
      "overrides:",
      '  "consumer>lib:peer": "2.10.0"',
    ].join("\n"),
  );
  const time = {
    "1.0.1": "2020-01-07T00:00:00Z",
    "2.9.0": "2020-01-06T00:00:00Z",
    "2.10.0": "2020-01-05T00:00:00Z",
    "2.11.0": "2020-01-10T00:00:00Z",
  };
  const packument = {
    "dist-tags": { latest: "2.11.0" },
    versions: Object.fromEntries(Object.keys(time).map((v) => [v, {}])),
    time,
  };
  const fixture =
    "globalThis.fetch = async () => Response.json(" +
    JSON.stringify(packument) +
    ")";
  const result = JSON.parse(
    execFileSync(
      process.execPath,
      [
        "--import",
        "data:text/javascript," + encodeURIComponent(fixture),
        fileURLToPath(
          new URL("./check-release-age-window.mjs", import.meta.url),
        ),
        "lib",
        "--json",
      ],
      {
        cwd: root,
        env: {
          ...process.env,
          PNPM_CONFIG_REFERENCE_TIME: "2020-01-10T00:00:00Z",
        },
      },
    ),
  );
  assert.equal(result.latestInstallableWithoutNewExclude.version, "2.10.0");
  assert.equal(result.targetIsInstallableWithoutNewExclude, false);
  assert.equal(
    result.rootPnpm.overrideMatches[0].selector,
    "consumer>lib:peer",
  );
  assert.equal(result.rootPnpm.catalogSpec, "2.10.0");
  assert.equal(
    result.packageWorkspaceReferences[0].path,
    "ai-gateway/package.json",
  );
});

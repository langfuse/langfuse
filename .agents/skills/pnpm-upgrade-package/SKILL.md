---
name: pnpm-upgrade-package
description: Use when upgrading a Langfuse workspace dependency or pnpm itself. Covers release-age and trust checks, dependency ranges, scoped overrides, and package manager pins.
---

# Upgrade a pnpm package

Ask for the package or target when missing; an explicit `latest` means the
registry's `latest` dist-tag. From the repo root, run the helper once. It
reports workspace references, overrides, patches, release times, and the
highest stable version that clears the age policy.

```sh
node .agents/skills/pnpm-upgrade-package/scripts/check-release-age-window.mjs <package> [targetVersion]
```

## Choose the update

- A human choosing upgrades in a terminal can use
  `pnpm update --interactive --latest --long` (the Trust column reflects
  `trustPolicy: no-downgrade`). For a selected target, use the exact version.
- For transitive updates or overrides, start with
  `pnpm why -r --ranges <package>` to see each direct parent's declared range.
- When the parent already allows the target, refresh the lockfile. Otherwise
  check `pnpm view <parent>@latest dependencies peerDependencies optionalDependencies --json`.
  Prefer upgrading the parent when its range admits a fixed version. If the
  latest parent still pins an affected range, use a parent-scoped override
  only for a fix within the parent's declared major, and explain the upstream
  constraint. Ask before taking on a major migration.
- Scope an override to its dependency group when appropriate, e.g.
  `"@prisma/client>prisma:peer": "-"`. For catalog dependencies, keep
  `catalog:` in the manifests and inspect the catalog entry's diff.
- Remove a temporary override once the compatible version resolves, and
  reinstall. Keep it only if the requested version drifts.

## Apply and verify

1. Run `pnpm install --dry-run --ignore-scripts` first to see baseline
   resolver drift.
2. To replay a past release-age or trust decision, set
   `PNPM_CONFIG_REFERENCE_TIME` to the original RFC 3339 timestamp for both
   the helper and pnpm in that shell; it anchors `minimumReleaseAge` and
   `trustPolicyIgnoreAfter`. Use the current clock for ordinary updates.
3. For an audit fix, run `pnpm audit --fix --no-add-release-age-exclusions`.
   Ask before adding `minimumReleaseAgeExclude` exceptions unless the task
   already authorizes them. An exception names the exact target, its required
   exact companions, and any exact peers installed in the workspace.
4. `--latest` can update the override governing a selected dependency: review
   the override diff and any warning naming an override pnpm could not update,
   and investigate unused-override warnings on a full resolution.
5. Check the lockfile diff for unrelated churn, and run
   `pnpm why -r <package>` to confirm the installed versions.

## Upgrade pnpm itself

Run `PNPM_CONFIG_PM_ON_FAIL=warn pnpm outdated pnpm`; the workspace's
`pmOnFail: ignore` hides pnpm from the ordinary report, and an outdated pin
exits 1 with a version table. Resolve the target with the helper and run
`pnpm self-update <version>` at the workspace root. Under Corepack this
updates `engines.pnpm` and `devEngines.packageManager.version` in
`package.json`; verify both, or edit both exact pins by hand if an older
runner rejects self-update.

Update the `pnpm@<version>` pins in `web/Dockerfile`, `worker/Dockerfile`,
`.devcontainer/Dockerfile`, and `.cursor/Dockerfile`. Check `pnpm --version`
and run `pnpm install --frozen-lockfile` with the new toolchain; investigate
frozen-install errors before regenerating any lockfile.

## Handoff

Report the target, any exceptions or retained overrides, and the
verification. Include a human commit command, with a branch-safe slug for
scoped packages and the exact name in the message:

```sh
git switch -c deps/bump-<package-slug>-to-<version> && git commit -m "chore(deps): bump <package> to <version>" --no-verify
```

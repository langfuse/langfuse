# Patched nodejs RPMs (enabled)

The web and worker images install Red Hat's `nodejs:26` RPMs from UBI to use the system OpenSSL FIPS provider.

Red Hat's newest `nodejs:26` build, `26.15.0-1`, lacks the `JSON.parse` memory corruption fix (CVE-2026-143945) that Node 26.15.1 ships, so `build.sh` rebuilds Red Hat's signed source RPM with that fix, and the web and worker images install the result (steps 1 to 4 below).

| File                                          | Role                                                                                                |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `build.sh`                                    | Rebuilds Red Hat's source RPM with the files in `PATCHES`; the header lists each patch and its CVE. |
| `0002-deps-V8-cherry-pick-c00d450dc609.patch` | The upstream fix commit, vendored with `git format-patch`; one file per fix.                        |
| `Dockerfile`                                  | Builds the RPMs, verifies the fixes and FIPS mode, and packs them into a scratch image.             |
| `install-nodejs.sh`                           | Installs the patched RPMs while they are newer than the repos' `nodejs`, otherwise Red Hat's.       |
| `test-node-security-fixes.js`                 | Fails unless the installed Node has every fix. Runs in this image and in the web and worker images. |

`.github/workflows/nodejs-rpm.yml` builds the image for amd64 and arm64 and publishes it to `ghcr.io/langfuse/langfuse-nodejs-rpm`. For a multi-patch example, `git show f0f65b838a -- scripts/docker/nodejs-rpm/` has four Node 24.22.1 fixes on Red Hat's `nodejs-24.21.0-1`.

## Reviving it

1. **Rebase the build.** Set `SRPM_NAME`, `SRPM_SHA256` and `DIST` in `build.sh` for Red Hat's current `nodejs:26` source RPM, keeping the `.lf1` suffix on `DIST`. Replace the `000*.patch` files with the upstream fixes (`git -C <node checkout> format-patch -1 --start-number 2 <commit>` from the release line's branch, for example `v26.x`), list them in `PATCHES` and the header, and check where they are inserted in the new RPM spec. Update the `%changelog` version and the workflow's `TAG`.
2. **Extend the test.** Add a check to `test-node-security-fixes.js` per fix
   that fails on Red Hat's build and passes on the patched one.
3. **Publish.** Uncomment the `pull_request` and `push` triggers in `nodejs-rpm.yml`. A pull request builds and verifies (a cold build takes about 70 minutes) but does not publish. To land step 4 in the same pull request, run the workflow manually on its branch (Actions, Build nodejs RPM, Run workflow); that publishes `<TAG>-<commit>` and prints the image line to pin, with the commit it was built from, in the job summary. Check that commit against the pull request before pinning. Only pushes to main publish `<TAG>` itself.
4. **Install it in both `web/Dockerfile` and `worker/Dockerfile`.** After
   the `MICRO_BASE_IMAGE` arg, add the image line the job summary printed and
   a stage for it:

   ```dockerfile
   ARG NODEJS_RPM_IMAGE=ghcr.io/langfuse/langfuse-nodejs-rpm:<TAG>@sha256:<digest>
   FROM ${NODEJS_RPM_IMAGE} AS nodejs-rpm
   ```

   In the `base` stage, replace the `nodejs` install with this one, which
   installs the patched RPMs and fails the build if Node lacks any fix:

   ```dockerfile
   COPY scripts/docker/nodejs-rpm/install-nodejs.sh scripts/docker/nodejs-rpm/test-node-security-fixes.js /opt/nodejs-rpm/
   RUN --mount=type=bind,from=nodejs-rpm,source=/rpms,target=/tmp/nodejs-rpms \
       dnf -y upgrade && \
       bash /opt/nodejs-rpm/install-nodejs.sh /tmp/nodejs-rpms \
       nodejs nodejs-libs npm nodejs-full-i18n openssl-fips-provider openssl-fips-provider-so && \
       dnf clean all && \
       node /opt/nodejs-rpm/test-node-security-fixes.js
   ```

   In the `rpm-installer` stage, replace the `RUN` that installs Node into `/mnt/rootfs` with the command below. The final RPM check requires the runtime to contain the same Node and full ICU versions tested in the build stage.

   ```dockerfile
   RUN --mount=type=bind,from=nodejs-rpm,source=/rpms,target=/tmp/nodejs-rpms \
       NODEJS_INSTALLROOT=/mnt/rootfs bash /opt/nodejs-rpm/install-nodejs.sh /tmp/nodejs-rpms \
       nodejs nodejs-libs npm nodejs-full-i18n openssl-fips-provider openssl-fips-provider-so \
       bash coreutils-single sed \
       tzdata ca-certificates crypto-policies wget && \
       test "$(rpm --root /mnt/rootfs -q nodejs nodejs-full-i18n)" = "$(rpm -q nodejs nodejs-full-i18n)" && \
       dnf --installroot /mnt/rootfs clean all && \
       rm -rf /mnt/rootfs/var/cache /mnt/rootfs/var/log/dnf*
   ```

## Disabling it again

Once Red Hat ships a newer `nodejs:26`, `install-nodejs.sh` installs it and logs `Red Hat's nodejs ... is newer than the patched ...`. If the image build still passes `test-node-security-fixes.js`, undo steps 3 and 4 and keep the new checks in the test.

#!/usr/bin/env bash
# Enabled; see README.md.
#
# Rebuilds Red Hat's nodejs:26 module RPMs from their source RPM with these
# fixes from a newer Node release, vendored verbatim from its release branch:
#   0002  nodejs/node@d89041a06325  CVE-2026-143945  JSON.parse memory
#                                   corruption (V8 c00d450dc609, Node 26.15.1)
# Patches apply in the order listed, which must follow upstream's when one
# rewrites code another adds.
#
# Everything else is Red Hat's: spec, patches (including the FIPS patch),
# configure flags and compiler flags. Node keeps linking the system OpenSSL, so
# node:crypto stays on RHEL's FIPS provider.
#
# The release gets a ".lf1" suffix on top of Red Hat's: it sorts above the
# vulnerable build and below any later Red Hat release, so the images switch
# back to Red Hat's package as soon as one exists
# (scripts/docker/nodejs-rpm/install-nodejs.sh).
#
# Runs as root on UBI 9 and writes the runtime RPMs to /out/rpms.
#   NODE_BUILD_JOBS   compile jobs (default: one per CPU; ~1.5 GB RAM each)
#   NODEJS_RPM_CHECK  1 runs the spec's %check test suite (default), 0 skips it
set -euo pipefail

readonly SRPM_NAME=nodejs-26.15.0-1.module+el9.9.0+25579+99f564d0.src.rpm
readonly SRPM_SHA256=6bb22049ed5bbd60af17451474181f6129bfdfe9b66e395108d55e10b93db14c
# UBI's public source repo: no Red Hat subscription needed. Source RPMs are
# architecture-independent, so the x86_64 path serves every build arch.
readonly SRPM_URL="https://cdn-ubi.redhat.com/content/public/ubi/dist/ubi9/9/x86_64/appstream/source/SRPMS/Packages/n/${SRPM_NAME}"
readonly DIST=.module+el9.9.0+25579+99f564d0.lf1
readonly -a PATCHES=(
  0002-deps-V8-cherry-pick-c00d450dc609.patch
)
readonly SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
readonly TOPDIR=/build/rpmbuild
readonly BUILD_JOBS="${NODE_BUILD_JOBS:-$(nproc)}"
readonly RUN_CHECK="${NODEJS_RPM_CHECK:-1}"

if [[ ! "$BUILD_JOBS" =~ ^[1-9][0-9]*$ ]]; then
  echo "NODE_BUILD_JOBS must be a positive integer" >&2
  exit 1
fi

dnf -y install --setopt=install_weak_deps=0 rpm-build dnf-plugins-core
# nodejs-packaging, a build dependency, only exists inside the module.
dnf -y module enable nodejs:26

mkdir -p "$TOPDIR"
curl --fail --show-error --silent --location --retry 5 --retry-all-errors \
  --output "/build/${SRPM_NAME}" "$SRPM_URL"
printf '%s  %s\n' "$SRPM_SHA256" "/build/${SRPM_NAME}" | sha256sum --check --strict -
rpmkeys --import /etc/pki/rpm-gpg/RPM-GPG-KEY-redhat-release
rpm --checksig "/build/${SRPM_NAME}"
rpm -i --define "_topdir ${TOPDIR}" "/build/${SRPM_NAME}"

readonly SPEC="${TOPDIR}/SPECS/nodejs.spec"
for patch in "${PATCHES[@]}"; do
  cp "${SCRIPT_DIR}/${patch}" "${TOPDIR}/SOURCES/"
done
# Apply after Red Hat's FIPS patch; %autosetup -S git_am applies %patchlist in
# order with git am, which fails on any patch that does not apply exactly.
sed -i "s|^0002-Disable-FIPS-options.patch\$|&$(printf '\\n%s' "${PATCHES[@]}")|" "$SPEC"
sed -i "s|^%changelog\$|&\n* $(LC_ALL=C date -u '+%a %b %d %Y') gage-clickhouse <gage.hainer@clickhouse.com> - 1:26.15.0-1${DIST}\n- Backport upstream Node security fixes: ${PATCHES[*]}\n|" "$SPEC"
for patch in "${PATCHES[@]}"; do
  grep -qx "$patch" "$SPEC" || { echo "Failed to add ${patch} to ${SPEC}" >&2; exit 1; }
done

# Red Hat builds with every dependency bundled, as the binary RPM's
# bundled(...) provides show. The spec derives that from its bootstrap bcond,
# which RHEL 9's rpm 4.16 does not propagate, so set it directly; without it,
# the build devendors Brotli and needs packages UBI does not carry.
readonly -a RPM_DEFINES=(
  --define "_topdir ${TOPDIR}"
  --define "dist ${DIST}"
  --define "_smp_build_ncpus ${BUILD_JOBS}"
  --define "_with_all_deps_bundled --with-all_deps_bundled"
)
dnf -y builddep "${RPM_DEFINES[@]}" "$SPEC"

check_flag=()
[ "$RUN_CHECK" = "1" ] || check_flag=(--nocheck)
rpmbuild -bb "${check_flag[@]}" "${RPM_DEFINES[@]}" "$SPEC"

# Only the packages the images install; debuginfo, -devel and -docs stay here.
mkdir -p /out/rpms
for name in nodejs nodejs-libs nodejs-full-i18n npm; do
  find "${TOPDIR}/RPMS" -name "${name}-[0-9]*${DIST}.*.rpm" -exec cp {} /out/rpms/ \;
done
test "$(find /out/rpms -name '*.rpm' | wc -l)" -eq 4
patches_json="$(for patch in "${PATCHES[@]}"; do
  printf '{"name":"%s","sha256":"%s"}\n' "$patch" \
    "$(sha256sum "${SCRIPT_DIR}/${patch}" | cut -d ' ' -f 1)"
done | paste -sd ,)"
printf '{"srpm":"%s","srpmSha256":"%s","patches":[%s],"check":%s}\n' \
  "$SRPM_NAME" "$SRPM_SHA256" "$patches_json" \
  "$([ "$RUN_CHECK" = "1" ] && echo true || echo false)" \
  > /out/rpms/build-info.json
ls -l /out/rpms

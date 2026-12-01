#!/usr/bin/env bash
# TODO(#21205): remove this pin once the UBI 9 AppStream nodejs:24 stream
# installs from the repo again. The x86_64 modulemd names nodejs 24.22.3,
# but those RPMs are not on the CDN. 24.22.1 was dropped from the index
# while the files stayed, so this downloads those exact RPMs by URL and
# does not consult the repo index.
#
# Usage: pin-ubi-nodejs.sh DEST [--npm]
#   DEST   directory to write the RPMs into (created if missing)
#   --npm  also download the matching npm RPM (build images only)
set -euo pipefail

dest=""
with_npm=0
for arg in "$@"; do
  case "$arg" in
    --npm) with_npm=1 ;;
    -*)
      echo "usage: pin-ubi-nodejs.sh DEST [--npm]" >&2
      exit 1
      ;;
    *)
      if [ -n "$dest" ]; then
        echo "usage: pin-ubi-nodejs.sh DEST [--npm]" >&2
        exit 1
      fi
      dest="$arg"
      ;;
  esac
done
if [ -z "$dest" ]; then
  echo "usage: pin-ubi-nodejs.sh DEST [--npm]" >&2
  exit 1
fi

arch="$(uname -m)"
rel="24.22.1-5.module+el9.8.0+25292+33251f3b"
base="https://cdn-ubi.redhat.com/content/public/ubi/dist/ubi9/9/${arch}/appstream/os/Packages/n"
npm_file="npm-11.19.1-1.24.22.1.5.module+el9.8.0+25292+33251f3b.noarch.rpm"
npm_sha="6b2bb31c67519054215f21b840341245985b9d72bd0bb0f44e66567925aebb77"

case "$arch" in
  x86_64)
    nodejs_sha="0e6b69370bc0eea098cc90caf2fb20d1b1a4dbd0741d65ff15f535b7cddee931"
    libs_sha="01e08654d4de52582cfc6dd88844697c1b87102516bee72e5d172374628b2f56"
    i18n_sha="272a3b6b3bdad30db84f305e360983d4165c3008d16f65564549fdb38bfbe880"
    ;;
  aarch64)
    nodejs_sha="a886e3ca19ce44f71c3b9ba904c6fa8d1b76d71dfbf7ab3650729ffb83bb0628"
    libs_sha="716a5a9cc8193e4ed5ae3d23166741ef40eddaa80a93e48d4c7aee02fb013377"
    i18n_sha="c70675cdea67dd62cd97e1a9deae786d934acef910952e4345377fa2b54e700a"
    ;;
  *)
    echo "unsupported architecture: ${arch}" >&2
    exit 1
    ;;
esac

mkdir -p "$dest"

fetch() {
  local file="$1"
  local sha="$2"
  curl -fsSL --retry 5 --retry-all-errors -o "${dest}/${file}" "${base}/${file}"
  echo "${sha}  ${dest}/${file}" | sha256sum -c -
}

fetch "nodejs-${rel}.${arch}.rpm" "$nodejs_sha"
fetch "nodejs-libs-${rel}.${arch}.rpm" "$libs_sha"
fetch "nodejs-full-i18n-${rel}.${arch}.rpm" "$i18n_sha"
if [ "$with_npm" -eq 1 ]; then
  fetch "$npm_file" "$npm_sha"
fi

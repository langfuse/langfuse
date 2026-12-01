#!/bin/sh
# Run a build command so cargo reuses a cached build of a local crate when the
# crate's sources match the build recorded in its target directory. Used by
# worker/Dockerfile, whose target directory is a BuildKit cache mount.
#
# Cargo treats a local crate as fresh when no source file is newer than its
# last build. `turbo prune` rewrites every mtime, so the crate would always
# rebuild; a cached prune layer can also carry mtimes older than a build of
# different sources, so cargo would reuse the wrong build. A content hash
# decides instead: on a match, the sources are aged so cargo reuses the build;
# otherwise they are touched so cargo rebuilds the crate. Registry and git
# dependencies are unaffected: cargo fingerprints them by version and features.
# Path dependencies are hashed with the crate, so they must live inside
# CRATE_DIR; the script fails on any that does not.
#
# Usage: reuse-cargo-build.sh CRATE_DIR COMMAND [ARG...]
set -eu

if [ "$#" -lt 2 ]; then
  echo "usage: $0 CRATE_DIR COMMAND [ARG...]" >&2
  exit 1
fi
crate_dir="$1"
shift
stamp="$crate_dir/target/.reuse-cargo-build-hash"

outside="$(
  cargo metadata --format-version 1 --locked --manifest-path "$crate_dir/Cargo.toml" |
    node -e '
      const path = require("node:path");
      const root = path.resolve(process.argv[1]);
      let json = "";
      process.stdin.on("data", (chunk) => (json += chunk));
      process.stdin.on("end", () => {
        for (const pkg of JSON.parse(json).packages) {
          const dir = path.dirname(pkg.manifest_path);
          const rel = path.relative(root, dir);
          if (pkg.source === null && (rel === ".." || rel.startsWith(".." + path.sep))) console.log(dir);
        }
      });
    ' "$crate_dir"
)"
if [ -n "$outside" ]; then
  echo "$0: path dependencies outside $crate_dir are not covered by its source hash:" >&2
  echo "$outside" >&2
  exit 1
fi

list_sources() {
  find "$crate_dir" \( -path "$crate_dir/target" -o -path "$crate_dir/node_modules" \) -prune \
    -o -type f -print0
}

hash="$(
  {
    rustc -vV
    ldd --version 2>&1 | head -n 1
    list_sources | LC_ALL=C sort -z | xargs -0 -r sha256sum
  } | sha256sum | cut -d ' ' -f 1
)"

if [ -f "$stamp" ] && [ "$(cat "$stamp")" = "$hash" ]; then
  echo "$0: $crate_dir unchanged since the cached build, reusing it" >&2
  list_sources | xargs -0 -r touch -d @0
else
  rm -f "$stamp"
  list_sources | xargs -0 -r touch
fi

"$@"

mkdir -p "$crate_dir/target"
echo "$hash" >"$stamp"

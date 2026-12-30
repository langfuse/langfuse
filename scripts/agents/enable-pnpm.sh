#!/usr/bin/env bash

# CI and prebuilt agent images may already provide the pinned pnpm directly.
required_pnpm_version="$(node -p "require('./package.json').devEngines.packageManager.version")" || return 1
if [[ "$(pnpm --version 2>/dev/null)" == "$required_pnpm_version" ]]; then
  return 0
fi

# An nvm installation is writable and already on PATH in later shells.
# With system Node, enable only the pnpm shim in the user's bin directory.
pnpm_prefix="$(npm prefix --global)"
if [[ ! -w "$pnpm_prefix/bin" ]]; then
  pnpm_prefix="$HOME/.local"
fi
mkdir -p "$pnpm_prefix/bin"
export PATH="$pnpm_prefix/bin:$PATH"
if [[ "$(corepack pnpm --version 2>/dev/null)" == "$required_pnpm_version" ]]; then
  corepack enable --install-directory "$pnpm_prefix/bin" pnpm
else
  # Install separately so npm doesn't collide with an existing pnpm binary.
  pnpm_dir="$pnpm_prefix/share/langfuse/pnpm"
  npm install --prefix "$pnpm_dir" --no-save "pnpm@$required_pnpm_version" || return 1
  ln -sf "$pnpm_dir/node_modules/.bin/pnpm" "$pnpm_prefix/bin/pnpm"
fi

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
if ! command -v corepack >/dev/null 2>&1; then
  npm install --global --prefix "$pnpm_prefix" corepack@0.36.0
fi
corepack enable --install-directory "$pnpm_prefix/bin" pnpm

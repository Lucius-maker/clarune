#!/usr/bin/env bash
set -euo pipefail

clarune_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
if [[ "${EUID}" -eq 0 ]]; then
  printf '%s\n' 'Clarune must run as a normal desktop user, not root. The Chromium sandbox stays enabled.' >&2
  exit 1
fi
if [[ ! -x "${clarune_root}/clarune-bin" ]]; then
  printf '%s\n' 'Clarune executable is missing. Extract the complete Linux archive again.' >&2
  exit 1
fi

# Do not inherit debugging or Node.js execution modes from an unrelated shell.
unset ELECTRON_RUN_AS_NODE NODE_OPTIONS ELECTRON_ENABLE_LOGGING
export CHROME_DESKTOP=clarune.desktop
exec "${clarune_root}/clarune-bin" "$@"

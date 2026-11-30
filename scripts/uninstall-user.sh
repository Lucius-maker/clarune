#!/usr/bin/env bash
set -euo pipefail
if [[ "${EUID}" -eq 0 ]]; then
  printf '%s\n' 'Run this uninstaller as your normal desktop user.' >&2
  exit 1
fi
clarune_data="${XDG_DATA_HOME:-${HOME}/.local/share}"
rm -f -- "${clarune_data}/applications/clarune.desktop" "${clarune_data}/icons/hicolor/scalable/apps/clarune.svg" "${clarune_data}/icons/hicolor/scalable/apps/clarune-v02.svg"
for size in 16 24 32 48 64 128 256 512; do
  rm -f -- "${clarune_data}/icons/hicolor/${size}x${size}/apps/clarune-v02.png" "${clarune_data}/icons/hicolor/${size}x${size}/apps/clarune.png"
done
if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "${clarune_data}/applications" || true
fi
printf '%s\n' 'Clarune desktop integration removed. Browsing data and the portable app folder are preserved.' 'If Clarune was your default browser, choose another browser in your system settings.'

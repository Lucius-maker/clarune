#!/usr/bin/env bash
set -euo pipefail

if [[ "${EUID}" -eq 0 ]]; then
  printf '%s\n' 'Run this installer as your normal desktop user; sudo is not needed.' >&2
  exit 1
fi
clarune_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
if [[ "${clarune_root}" == *%* || "${clarune_root}" == *$'\n'* || "${clarune_root}" == *$'\r'* || "${clarune_root}" == *$'\t'* ]]; then
  printf '%s\n' 'Move Clarune to a folder without %, tab, or newline characters before registering the application menu.' >&2
  exit 1
fi
if [[ ! -x "${clarune_root}/clarune" || ! -x "${clarune_root}/clarune-bin" ]]; then
  printf '%s\n' 'Run install-user.sh inside the extracted portable Linux package.' >&2
  exit 1
fi
clarune_data="${XDG_DATA_HOME:-${HOME}/.local/share}"
clarune_apps="${clarune_data}/applications"
clarune_icons="${clarune_data}/icons/hicolor/scalable/apps"
mkdir -p -- "${clarune_apps}" "${clarune_icons}"
# A new themed icon name invalidates the old green-crescent icon cache.
# Keep clarune.svg updated as well for pre-existing shortcuts that use it.
cp -- "${clarune_root}/clarune.svg" "${clarune_icons}/clarune.svg"
cp -- "${clarune_root}/clarune.svg" "${clarune_icons}/clarune-v02.svg"
for size in 16 24 32 48 64 128 256 512; do
  icon_source="${clarune_root}/resources/app/assets/icons/${size}x${size}/clarune.png"
  if [[ -f "${icon_source}" ]]; then
    icon_target="${clarune_data}/icons/hicolor/${size}x${size}/apps"
    mkdir -p -- "${icon_target}"
    cp -- "${icon_source}" "${icon_target}/clarune-v02.png"
    cp -- "${icon_source}" "${icon_target}/clarune.png"
  fi
done

# Desktop entry Exec uses its own escaping rules, not shell escaping.
# Encode backslashes at both desktop-value and Exec parsing layers; quote the
# executable; escape reserved quote, dollar, and backtick characters. A literal
# percent is rejected above because some desktop launchers fail to resolve %%
# in an executable path even though the field-code escape is specified.
clarune_exec="${clarune_root}/clarune"
clarune_exec="${clarune_exec//\\/\\\\\\\\}"
clarune_exec="${clarune_exec//\"/\\\\\"}"
clarune_exec="${clarune_exec//\$/\\\\\$}"
clarune_exec="${clarune_exec//\`/\\\\\`}"
{
  printf '%s\n' '[Desktop Entry]' 'Version=1.0' 'Type=Application' 'Name=Clarune' 'GenericName=Web Browser' 'GenericName[zh_CN]=网页浏览器'
  printf '%s\n' 'Comment=Clarune web browser' 'Comment[zh_CN]=Clarune 网页浏览器'
  printf 'Exec="%s" %%U\n' "${clarune_exec}"
  printf '%s\n' 'Icon=clarune-v02' 'Terminal=false' 'Categories=Network;WebBrowser;' 'MimeType=x-scheme-handler/http;x-scheme-handler/https;' 'StartupNotify=true' 'StartupWMClass=Clarune' 'Actions=private;'
  printf '\n%s\n' '[Desktop Action private]' 'Name=New private window' 'Name[zh_CN]=新建隐私窗口'
  printf 'Exec="%s" --private\n' "${clarune_exec}"
} > "${clarune_apps}/clarune.desktop"
chmod 0644 -- "${clarune_apps}/clarune.desktop"
if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "${clarune_apps}" || true
fi
if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -f -t "${clarune_data}/icons/hicolor" >/dev/null 2>&1 || true
fi
printf '%s\n' 'Clarune is now in your application menu.' 'Keep this extracted folder in place; the launcher points to it.' 'Use Clarune Settings to request default-browser status, or run:' '  xdg-settings set default-web-browser clarune.desktop'

# Clarune 0.2.0-beta.6 — internal test build

Official download page: <https://clarune.282844.xyz/>

This repository is the open-source codebase, licensed under the PolyForm Noncommercial License 1.0.0.

Linux x86_64 browser with a real two-row tab/toolbar layout and a unified new blue/cyan icon. See `README.zh-CN.md` for running and upgrading, and `docs/VERIFICATION.zh-CN.md` for actual test scope.

Exit the old version, run `./uninstall-user.sh` from its extracted directory to remove the old launcher/icon, then extract the beta.6 portable package. Run `./install-user.sh` as your ordinary desktop user to register the new launcher/icon, then run `./clarune`. The uninstaller preserves `~/.config/Clarune` browsing data. Top mode no longer keeps a sidebar. Existing explicit layout choices are preserved.

The application source and icon assets have changed; the Electron 45.0.0 engine is reused byte-for-byte from the supplied beta.5 archive. This is not a browser-engine upgrade or a claim of performance superiority over Chrome/Firefox. Internet site compatibility, hardware acceleration and every desktop environment have not been certified.

Beta.6 adds in-place page text translation, usage-ranked frequent sites, and three offline mini-games (2048, memory cards, Snake). Translation still requires a reachable online translation provider.

## License

Clarune source code and artwork are licensed under the PolyForm Noncommercial License 1.0.0: free for personal, educational, research and other non-commercial use; commercial use is not permitted. See `LICENSE`.

## Contributor notice

Claude (Anthropic) is not a contributor to this repository. The "Claude" entry that may appear in GitHub's contributor list is generated from a `Co-Authored-By` metadata line in an early commit that has since been rewritten and removed; it does not reflect any code contribution. All code in this repository was written by Lucius-maker.

# Clarune security design and boundaries

This document describes the intended security boundary of Clarune 0.2.0-beta.2. It is not an independent audit or a guarantee of safety. Behavior is determined by the shipped source and verified tests.

## Trust boundaries

1. The local browser chrome is the privileged interface. It receives a deliberately limited preload bridge.
2. Remote websites render in separate Electron WebContentsViews. They must not receive the browser chrome's preload, Node.js integration, arbitrary IPC access, or filesystem access.
3. Remote web renderers use Chromium sandboxing, context isolation and web security. Certificate errors are not globally bypassed. Untrusted navigation is restricted to accepted browser URLs.
4. Main-process commands validate the originating trusted chrome frame and the requested action. URL, settings, import and persisted-data inputs are checked before use.
5. Reading mode returns extracted plain text to the chrome. Article HTML is not inserted into the privileged UI.

The relevant upstream guidance is the [Electron security tutorial](https://www.electronjs.org/docs/latest/tutorial/security) and [process sandbox documentation](https://www.electronjs.org/docs/latest/tutorial/sandbox). Electron is a desktop application framework; embedding arbitrary websites makes the application responsible for its additional security boundary. Using Chromium is not itself evidence of Chrome or Firefox security equivalence.

## Profile and private sessions

Clarune uses its own profile directory. Normal workspaces share one browsing profile and are organizational groups, not isolation containers. The normal profile can contain settings, bookmarks, history, restored tab URLs, cookies and site storage. OS account permissions protect these files; application-state storage is not an encrypted vault.

Private windows use temporary session partitions and do not write normal history or tab-restore state. Closing a private window does not erase files you deliberately downloaded, printed output, clipboard contents, external network logs, operating-system swap, or evidence held by websites. A private window does not anonymize its network connection.

## Permissions and downloads

Potentially sensitive site permissions are denied or require explicit user action through browser-controlled prompts. Settings can revoke remembered application grants. Chromium's operating-system integration and a site's own permission behavior may impose additional limits.

Downloads are saved at the user's direction, with visible progress and control. The application does not automatically execute downloaded programs. Request blocking is not antivirus scanning and does not certify that a download is safe.

## Tracking protection

The bundled rule set covers a limited set of commonly used third-party tracking hostnames. It is not equivalent to a full filter-list engine, uBlock Origin, Firefox Enhanced Tracking Protection, Safe Browsing, or a fingerprint-resistance system. A blocked-request count is an operational count, not proof of threats prevented or anonymity gained.

## Distribution

The portable launcher never adds `--no-sandbox`. It rejects root execution and removes inherited Node execution options. Packaging also turns off Electron's RunAsNode, EnableNodeOptionsEnvironmentVariable, EnableNodeCliInspectArguments, and GrantFileProtocolExtraPrivileges fuses, then reads the binary's fuse wire back to verify the settings. These fuse settings apply to the packaged executable, not the original development Electron binary. If a Linux security policy prevents sandbox creation, configure the trusted installation or user-namespace policy with a system administrator; do not disable the sandbox.

The Linux package preserves Electron's license, Chromium notices, runtime components and sandbox helper. The helper is shipped without SUID privileges. Any SUID setup must be performed by an administrator on an integrity-checked installation in a root-owned directory. The per-user installer does not edit system security policies.

SHA-256 checksums detect differences against the provided checksums; the current release does not include publisher signatures. There is no signed auto-update infrastructure. Engine security fixes require rebuilding and redistributing with a maintained Electron version. Do not interpret a fixed version number as a perpetual security guarantee.

## Known missing assurances

- No independent penetration test or formal isolation proof.
- No broad web-platform / accessibility / hardware-media conformance certification.
- No password-manager or credential-vault design.
- No complete extension security policy or marketplace.
- No maintained malicious-site reputation service.
- No production incident-response or signed-update service.

Before a public production release, treat those as engineering work: define the update and vulnerability-response process, audit IPC and navigation boundaries, test a broad site and permission matrix, sign releases, and validate target operating systems.

## Reporting

No public security contact or service endpoint has been invented for this source release. Report issues to the project owner through their actual chosen channel. Include the exact Clarune version, operating system, a minimal reproduction and whether the issue crosses the website-to-local-application boundary. Avoid sharing real credentials or private browsing history.

## Favicon requests in beta.2

The chrome document permits HTTP(S) and bounded raster-image data favicons in image contexts only. Scripts remain local, connect-src remains none, no site image obtains the preload bridge, and the main process rejects local/privileged/credential-bearing favicon URLs. Image requests use no-referrer. Default home shortcuts request favicons directly from their own sites, so opening the new-tab page can generate those image requests. No third-party favicon aggregator is used. This behavior is not a promise of anonymity or zero network requests.

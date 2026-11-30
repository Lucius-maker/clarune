# Third-party notices

Clarune is an independent browser application. It is not affiliated with Mozilla, Firefox, Google, Chromium, Electron, or the OpenJS Foundation. No Firefox logos, source tree, or trademarks are repackaged as Clarune branding.

## Clarune source

Original application code and artwork are distributed under the PolyForm Noncommercial License 1.0.0 in `LICENSE` (in a portable release, `LICENSE-CLARUNE` and `source/LICENSE`). Commercial use is not permitted. The third-party components below retain their own licenses.

## Electron and Chromium

This beta.2 package reuses, without changing the engine binary, the Electron 45.0.0 runtime included in the supplied beta.1 package. The exact development dependency is recorded in `package-lock.json`. Its Electron license is preserved as `LICENSE` at the portable package root, and Chromium/dependency notices are preserved as `LICENSES.chromium.html`. Do not remove those files when redistributing. The runtime includes Chromium, Node.js, V8 and other separately licensed components.

- Electron source and license: <https://github.com/electron/electron>
- Electron distribution: <https://www.electronjs.org/>
- Chromium open-source project: <https://www.chromium.org/>
- Node.js: <https://nodejs.org/>

## Mozilla Readability

Reader mode uses the `@mozilla/readability` package under the Apache License 2.0. Its original license and files are included in `resources/app/node_modules/@mozilla/readability/` in the portable build. Clarune exposes extracted article text; it does not claim to reproduce every aspect of Firefox Reader View.

- Source and license: <https://github.com/mozilla/readability>

## Tracking protection rules

The application contains a small manually maintained set of well-known tracking hostnames for conservative third-party request blocking. This is not an included copy of EasyList or EasyPrivacy, and it is not equivalent to uBlock Origin. Hostnames identify network destinations and do not imply affiliation.

## UI fonts and website icons

This build uses fonts installed on the operating system and does not redistribute font files. Website favicons are requested from the visited site or its declared icon URL; they remain the property of the respective site owners. They are not Clarune branding.

## Build dependencies

The complete lockfile is included in `source/package-lock.json`. Development dependencies are not copied wholesale into the executable application. To audit and reproduce the source build, run `npm ci` from the source directory with a supported Node.js version and access to the original registries.

# Dependencies

Record every direct dependency here before adding it, tools used only for development included, with its licence and whether the app ships it. The rule covers dependencies of dependencies too. These licences need no asking: MIT, BSD (2- or 3-clause), Apache-2.0, ISC, zlib, 0BSD, Unlicense, CC0 and BlueOak-1.0.0. Anything else is asked about first.

The database is SQLite through `node:sqlite`, which is part of Node 24 and of the Node inside Electron 45: nothing extra to install or ship for it. The app's own code imports only Node's built-in modules and Electron, so nothing from `node_modules` but Electron's runtime goes in the app.

The Reminders helper (`src/reminders/helper.swift`) is written in Swift and uses only Apple's own frameworks, EventKit and Foundation, which are part of macOS. Building it needs Apple's command line tools (`xcode-select --install`), which bring the Swift compiler; `scripts/build.mjs` runs it. Nothing from them goes in the app but the helper's own compiled program.

| Name | Used for | Licence | Shipped in the app? |
|---|---|---|---|
| typescript 7.0.2 | Checking the types (`./check`). Brings `@typescript/typescript-darwin-arm64` (Apache-2.0). | Apache-2.0 | No |
| @types/node 24.19.2 | Node's types, for the type check. Brings `undici-types` (MIT). | MIT | No |
| electron 45.2.3 | The app itself: the window, and the runtime the app ships. To download it, it brings `@electron/get` (MIT) and `@electron-internal/extract-zip` (MIT), and through them `debug` (MIT), `ms` (MIT), `env-paths` (MIT), `graceful-fs` (BlueOak-1.0.0), `progress` (MIT), `semver` (ISC), `sumchecker` (Apache-2.0) and `undici` (MIT); development only. Electron includes Chromium, which carries some LGPL and MPL-2.0 parts (FFmpeg, NSS and others), shipped unmodified with Chromium's notice file. Their licences were checked when Electron was chosen, on 2026-11-08. | MIT | Yes (its runtime) |
| esbuild 0.28.2 | Building the app into `dist/` (`scripts/build.mjs`). Brings `@esbuild/darwin-arm64` (MIT). | MIT | No |
| playwright-core 1.65.0 | Driving the hidden window in tests. No browsers downloaded: it drives Electron. | Apache-2.0 | No |

The lock file also lists esbuild's and TypeScript's builds for other platforms (MIT and Apache-2.0). npm installs only the one for the Mac it runs on.

What the built app ships besides its own code: Electron's runtime, with Electron's licence (`LICENSE.electron.txt`) and Chromium's notices (`LICENSES.chromium.html`) in the app's Resources folder. Beside them are the app's own licence (`LICENSE.txt`, a copy of `LICENSE`) and `LICENSES.frameworks.txt` (from `build/`), the notice for two small frameworks inside Electron's app that neither of Electron's notices names: Mantle 1.0 and ReactiveObjC 3.1.0, both MIT, used by Electron's updater and not by this app. That notice says which of its lines were read from the frameworks on disk and which came from general knowledge. No fonts: the window uses the Mac's own. The icon and the scenes in the empty pane are this repo's own drawings.

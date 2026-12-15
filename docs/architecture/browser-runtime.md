# Browser Runtime

The `postbuild` hook bundles the compiled game entry point as `dist/core/browser.js`.
Both `hypertoken-monorepo/browser` and the root's `browser` condition point
to this file and share the root's declarations. `core/browser/build.js` also
supports custom entry points. It supplies shims for Node-oriented modules such as `buffer`, `crypto`, `worker_threads`, `path`, `url`, and `ws`.

The browser build aliases `@automerge/automerge` to its `fullfat_base64` entry point. That package entry embeds Automerge's WASM implementation so a separate `.wasm` file does not need to be loaded at runtime. Browser applications still use the TypeScript Engine and Chronicle APIs.

Use [`npm run build:browser`](../browser/browser-builds.md) to bundle your browser entry point. [Static hosting](../browser/static-hosting.md) can serve the generated assets, subject to the application's networking and persistence configuration.

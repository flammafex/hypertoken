# Automerge in the browser

HyperToken has no separate WASM backend. The Engine and action registry are
TypeScript, and the Chronicle uses Automerge. The browser build embeds
Automerge's own WASM. The bundler aliases `@automerge/automerge` to its
`fullfat_base64` entry point, which inlines the WASM as base64 and calls
`initSync` when the module loads. No separate `.wasm` file is requested.

The optional Rust-to-WASM acceleration layer was removed earlier and is not
part of this build.

Build a browser entry with the shared script:

```bash
node --loader ./test/ts-esm-loader.js core/browser/build.js \
  --entry path/to/your-game.js \
  --out path/to/bundle.js
```

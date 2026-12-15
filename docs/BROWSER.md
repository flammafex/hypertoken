# Browser Deployment Guide

For an installed game, import the [standalone ES module](browser/index.md)
from `hypertoken-monorepo/browser`. It includes the game API and embedded
WASM. Use the shared build infrastructure in `core/browser/` to bundle
custom entry points from a checkout.

## Quick start

```bash
# Build any game for the browser:
npm run build:browser -- --entry path/to/your-game.js --out path/to/bundle.js
```

## How it works

The Engine uses several Node.js built-ins that don't exist in browsers:

| Node.js module | Browser shim | Notes |
|----------------|-------------|-------|
| `node:buffer` | `buffer` npm package | Base64 encoding |
| `node:crypto` | Web Crypto API | `randomBytes`, `createHash`, `randomUUID` |
| `node:events` | `events` npm package | `EventEmitter` |
| `node:worker_threads` | Empty stub | Not used by the engine |
| `node:url` / `node:path` | Empty stub | Not used by the engine |
| `ws` | Native `WebSocket` | Browser has built-in WebSocket |

The shims live in `core/browser/shims.js` and are applied automatically by the
shared esbuild configuration in `core/browser/build.js`.

### Automerge WASM

Automerge 3.x uses a WASM backend. The browser build uses Automerge's
`fullfat_base64` entry point, which inlines the WASM binary as base64 and
initializes it synchronously via `initSync()`. This adds ~2.7MB to the bundle
but eliminates the need for `.wasm` file loading.

## Building a game for the browser

### 1. Write your game client

Create a JS file that imports from the Engine:

```javascript
import { Engine } from '../../../engine/Engine';
import { setupMyGameSync } from '../crdt-actions';

const engine = new Engine();
```

### 2. Build the bundle

```bash
npm run build:browser -- \
  --entry examples/your-game/web/client.js \
  --out examples/your-game/web/bundle.js \
  --minify
```

### 3. Serve the files

```bash
cd examples/your-game/web
python3 -m http.server 8080
# Open http://localhost:8080
```

### 4. WebSocket URL auto-detection

Your client should auto-detect the WebSocket URL from the page location:

```javascript
function autoDetectWsUrl() {
  if (window.location.protocol === 'file:') return 'ws://localhost:3000';
  const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return wsProto + '//' + window.location.host + '/ws';
}
```

In production behind nginx, this becomes `wss://yourdomain.com/ws`.

## Production deployment

See [Static hosting](browser/static-hosting.md) for serving the bundle and
configuring WebSocket proxying.

## The Automerge proxy issue

Automerge document proxies don't fully support `Object.values()`. When
deriving data from an Automerge-backed state, always serialize first:

```javascript
// Wrong — may return empty/undefined on Automerge proxies
const values = Object.values(state.tokens);

// Correct — serialize to plain object first
const plain = JSON.parse(JSON.stringify(state));
const values = Object.values(plain.tokens);
```

Note: Automerge 3.2.6 appears to have fixed `Object.values()` on proxies,
but the serialization pattern is still recommended for safety.

## Files

| File | Purpose |
|------|---------|
| `core/browser/shims.js` | Browser polyfills for Node.js built-ins |
| `core/browser/build.js` | Shared esbuild configuration + CLI |

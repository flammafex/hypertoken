# Browser runtime

## Run the quick start in a browser

Start with [first-game.mjs](../quick-start.md#build-a-game). From the
[separate project](../quick-start.md#install-in-a-separate-project), copy the
game and the standalone browser module into an empty `public` directory:

```bash
mkdir public
cp first-game.mjs public/
cp node_modules/hypertoken-monorepo/dist/core/browser.js public/
```

From a built checkout, use `cp dist/core/browser.js public/` for the last
command. Save this as `public/index.html`. The import map lets the game use
the same import as in Node.js.

```html
<!doctype html>
<meta charset="utf-8">
<title>Last stone</title>
<h1>Last stone</h1>
<p id="result">Playing…</p>
<script type="importmap">
  { "imports": { "hypertoken-monorepo": "./browser.js" } }
</script>
<script type="module">
  import { outcome } from "./first-game.mjs";
  document.querySelector("#result").textContent = outcome;
</script>
```

Serve the directory over localhost or HTTPS for Web Crypto. For example,
with Python 3:

```bash
python3 -m http.server 8080 --bind 127.0.0.1 --directory public
```

Open `http://127.0.0.1:8080/`. The page should show `Bo won in 2 moves.`
This example runs the host locally. For hidden hands across devices, keep the
[host on a server](../security/privacy-limitations.md).

## Use a bundler

Import the game API and the browser storage adapter in your application:

```ts
import { defineGame, createHumanAdapter } from "hypertoken-monorepo/browser";
import { IndexedDBAdapter } from "hypertoken-monorepo/storage/indexeddb";
```

Bundlers that select the `browser` condition also resolve the package root
to the same ES module. Its game API includes all three player adapters,
simulation and replay. The module embeds Automerge WASM and the required
browser shims. Use the root or `/browser` for the in-process MCP adapter;
the SDK server lives in `/mcp` on the host.

Use the [shared builder](browser-builds.md) when bundling a custom entry
point from this checkout. For local saves, use [IndexedDB](../persistence/indexeddb.md).

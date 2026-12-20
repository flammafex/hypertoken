# Contributing

Contributions should be small, source-backed, and explicit about CRDT
semantics. Read `AGENTS.md`, [How HyperToken works](concepts/index.md) and
the [architecture overview](architecture/index.md) first. Preserve ESM imports
with `.js` extensions, strict TypeScript, `category:verb` action names,
`type:name` events, immutable tokens, and one canonical game document per Engine.
Changes to the [stable contracts](api/contracts.md) need a matching
documentation and conformance update.

## Development

```bash
npm install
npm run build
npx tsc --noEmit
npm run test:quick
```

Use the relevant focused commands for changes:

```bash
npm run test:unit
npm run test:network
npm run test:persistence
node test/run-all.js --only conformance
npm run test:package -- --node-only
npm run test:cuttle:sync
npm run test:cuttle:crypto
npm run test:cuttle:hardening
```

The repository uses a custom test runner, not Jest or Vitest. Use fixed seeds
for randomness and the ESM loader for individual TypeScript tests, for example:
`node --loader ./test/ts-esm-loader.js test/testSync.ts`.

## Verify the guides

`CHROME_BIN=chromium npm run test:package` builds a tarball, installs it offline and runs the
[quick start](quick-start.md), [tutorial](examples/custom-game.md), replay,
privacy and recovery examples. It also plays a seat through the documented
MCP server. Set `CHROME_BIN` to your Chrome or Chromium executable. The
browser quick start and IndexedDB recovery run in a fresh headless profile.
For a local smoke test without a browser, `npm run test:package -- --node-only`
uses Node and memory storage. This mode is unavailable in CI.

For the documentation site, install `requirements-docs.txt` in a Python
environment, then run `python3 -m mkdocs build --strict`. Include new pages
in `mkdocs.yml`. Missing pages and broken section links fail the build.
Use `CHROME_BIN=chromium npm run release:check` for strict types, the
functional suite and the isolated package checks together. Forgejo runs
this command with Node 20 and Chromium in `.forgejo/workflows/ci.yml`.
For release candidates, follow `docs/TESTING.md` in the checkout to verify a
fresh cache, Chrome with IndexedDB, extended tests and paired benchmarks.

## Source conventions

Game rules belong in `defineGame()` definitions; moves change a match only
through checked play. With the advanced Engine, all document mutations go
through `engine.dispatch()`; use `game:setState` for game-specific keys.
Defined matches reserve `game`, `gameDefinition` and `gameRecord`. Registered
handlers should use their execution context's `mutate()` for internal
registry writes. Do not relax
`strict`, change protected interfaces, or edit security-critical E2E code
without review. Additive actions are safer than renaming existing ones. Update
documentation when behavior changes, and never commit secrets or generated
artifacts.

Use conventional commit prefixes such as `fix:`, `feat:`, `test:`, or `docs:`.

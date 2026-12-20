# AGENTS.md

Guidance for Codex / AI agents working in this repository. Read this before making changes.

## Repository at a glance

HyperToken is a framework for defining, executing, simulating and verifying games that humans and artificial intelligence can play using the same rules. Use `defineGame()` and player sessions for gameplay. Document matches support saving, branching and optional sync through Automerge. Memory matches share the decision runtime without constructing an Engine.

- **Runtime:** Node.js 18+ (server/CLI), browser (examples); optional Python client for training
- **Language:** TypeScript (ESM, strict)
- **License:** Apache 2.0

## Repo layout

```
core/          Game pieces and containers, game document (Chronicle), sync manager (ConsensusCore)
core/browser/  Browser build infrastructure (shims.js, build.js)
core/storage/  Storage adapters (MemoryAdapter, FilesystemAdapter, IndexedDBAdapter)
core/StorageAdapter.ts  Storage adapter interface
engine/        Definitions, sessions, dispatch, simulation, replay, document host and optional Engine services
network/       P2P & server (PeerConnection, AuthoritativeServer, HybridPeerManager, MessageCodec, E2EEncryption)
cli/           CLI entrypoint (index.ts → commands/{relay,mcp,bridge}.ts)
examples/      Blackjack, Cuttle, Poker, Hanabi, Coup, Liar's Dice, Prisoner's Dilemma
mcp/           Blackjack and Cuttle MCP adapters (games/)
ai/            Gym/PettingZoo-style interfaces, ONNX policies, WebSocket bridge, Python package
docs/          Quick start, examples, AI integration, architecture, testing, and reference
patterns/      Pattern reference
benchmark/     Benchmark scripts
test/          Custom test runner (no Jest/Vitest)
```

**Library entrypoint:** `core/index.ts` publishes the seven game runtime exports and their types. See [framework contracts](docs/api/contracts.md) and [package imports](docs/api/index.md#package-imports) for `/engine`, `/model`, `/rl`, storage and other subpaths. Deep `.js` imports are private.

## Setup, run, test, lint, build

```bash
npm install              # install deps
npm run build            # clean + shipping tsc build + copy required examples
npm run test:package -- --node-only # local isolated package smoke without Chrome
CHROME_BIN=chromium npm run release:check # verify + installed Node and Chrome/IndexedDB
npm run build:browser    # Shared esbuild script; pass --entry and --out for your game
npm run clean            # rm -rf dist

# Tests (custom runner, no Jest/Vitest)
npm run test:quick       # ~10s: core + engine
npm run test:unit        # ~30s: core + engine + exporters
npm run test            # ~2min: full suite incl. integration & network
npm run test:sync:spike  # Phase 1 CRDT sync spike tests
npm run test:sync:hardening  # Phase B sync hardening tests
npm run test:persistence  # Phase C persistence tests
npm run test:cuttle:sync  # Cuttle CRDT sync tests
npm run test:cuttle:crypto  # Retained Cuttle crypto helper tests
npm run test:cuttle:hardening  # Cuttle hardening tests
npm run test:cuttle:privacy    # Cuttle authoritative room privacy tests
npm run test:rl                # RL interface tests
npm run test:rl:bridge         # WebSocket environment bridge tests
npm run test:pd                # Prisoner's Dilemma tests
npm run test:coup              # Coup engine regressions + seeded bot games
npm run test:poker             # Poker engine regressions + seeded bot games
npm run test:liars-dice        # Liar's Dice reveal/privacy regressions + seeded bot games

# Single test file (custom ESM loader resolves .js → .ts):
node --loader ./test/ts-esm-loader.js test/testCore.js

# Run games
npm run blackjack        # Terminal Blackjack with betting
npm run cuttle           # Card combat
npm run poker            # Heads-up Hold'em against a bot
npm run prisoners-dilemma # Strategy demo
npm run pd:tournament     # Strategy tournament

# Infrastructure
npm run relay            # P2P relay server
npm run mcp              # LLM MCP server
npm run bridge           # Local WebSocket bridge for RL environments
```

**Lint:** No ESLint/Prettier/Biome configured. Typechecking via `tsc` (strict mode). No dedicated lint script — run `npx tsc --noEmit` to typecheck.

**Docker:** `docker build -t hypertoken:latest .` then `docker compose up relay` (see `DOCKER.md`, `docker-compose.yml`).

## Coding conventions

- **ESM throughout** — `"type": "module"`; imports use `.js` extensions even for `.ts` files (the test loader at `test/ts-esm-loader.js` resolves them).
- **Strict TypeScript** — `strict: true`; `allowJs: true` enables file-by-file `.js`→`.ts` migration (codebase is mixed).
- **Action naming** — `category:verb` across nine built-in prefixes: `stack:`, `space:`, `agent:`, `token:`, `tokens:`, `source:`, `game:`, `rule:`, `debug:`.
- **Event naming** — `type:name` (e.g., `state:updated`, `net:ready`, `state:changed`).
- **Everything extends `Emitter`** (`core/events.ts`) for event-based comms.
- **Tokens are immutable** — never modified, only created/destroyed. Provenance via `_mergedFrom` / `_splitFrom`.
- **State mutations go through `engine.dispatch()`** — never direct `session.change()` from caller code. Game-specific state writes use `game:setState` (whole-key `value` or field-level `patches`), except a `defineGame()` match's `doc.game`: it stores the position and random cursor as one immutable JSON value, replaced only by `game:play` or the match-local `game:setPosition`. Registered action handlers use their frozen `ActionExecutionContext.mutate()` helper for internal registry writes, preserving one outer lifecycle; Blackjack and Cuttle are fully migrated.
- **Single-path dispatch** — all Engine actions (`category:verb`) route through `engine.dispatch()` to the TypeScript `ActionRegistry`, which mutates the game document (`Chronicle`) via `session.change()`.
- **ActionProfiler is opt-in** — `Engine.dispatch` wraps handlers with the explicitly supplied `EngineOptions.profiler`; pass `globalProfiler` from `benchmark/ActionProfiler.js` when profiling is desired.
- **StorageAdapter pattern** — use `engine.useStorage(adapter)` + `await engine.persist(name)` / `await engine.resume(name)` for persistence (not the old save-state-plugin monkey-patching).
- **HistoryManager uses periodic checkpoints** — not per-action snapshots. Checkpoints are taken every 50 actions, capped at 5. This bounds memory to O(checkpoints × docSize) instead of O(actions × docSize). Undo restores to the nearest checkpoint.
- **Document compaction** — `engine.compact()` discards CRDT history via `A.from(A.toJS(doc))`, keeping only current state. It rejects while a network or sync is attached; explicitly disconnect before compacting at a game-phase boundary. All peers must compact at the same epoch boundary.
- **Branching (fork/merge)** — `engine.fork()` creates a branch with a new actor ID. `engine.mergeFrom(fork)` merges document changes without checking their combined outcome for game legality. Forked engines use the same dispatch path.
- **Automerge proxy issue** — `Object.values()` may not work on Automerge proxies; use `JSON.parse(JSON.stringify(state))` before derivation logic. Also, `doc.x = doc.x || {}` throws on existing objects — use `if (!doc.x) doc.x = {};`.
- **Seeded randomness** — `mulberry32` + `shuffleArray` (`core/random.js`). Tests use fixed seeds for reproducibility.
- **Apache 2.0 license header** on source files (see `core/index.ts:1-15`).

## Testing expectations

- **Custom test runner** — no Jest/Vitest. Tests use hand-rolled `test()` / `assert()` helpers with pass/fail summary and `process.exit(1)` on failure (pattern documented under "Writing Tests" in `docs/TESTING.md`).
- **ESM loader required** for `.ts` test files: `node --loader ./test/ts-esm-loader.js test/<file>`.
- **Use fixed seeds** for any randomness in tests (e.g., `stack.shuffle(123)`).
- **Test categories:** core, engine, exporters, script, agent, policy, crypto, random, integration, sync, rule-sync, stress.
- ⚠️ `test/testCore.js` is a bare `console.log` script without assertions — it does **not** follow the documented `test()`/`assert()` pattern and always exits 0. Do not use it as a template for new tests; follow `docs/TESTING.md` instead.

## PR / review expectations

- **Working tree discipline** — recent commits completed the engine refactor: `engine.dispatch()` is now the sole state-mutation path (with `game:setState` for game-specific state), and the examples are migrated. Check `git log` before touching engine/network code.
- **Commit messages** follow conventional-commits style (`feat:`, `fix:`, `refactor:`, `docs:`, `test:`) — match existing style.
- **Keep diffs clean** — no linter auto-formatting configured; don't reformat untouched code.
- **Docs and code must agree** — several docs are out of sync with code (see "Known inconsistencies" below). If your change affects documented behavior, update the doc in the same PR.
- **No secrets** — `.env` and `.env.local` are gitignored; never commit credentials.

## Constraints — do not touch without asking

1. **`network/E2EEncryption.ts`** — security-critical (direct ECDH-derived AES-GCM; HKDF is currently unused). No visible security audit or constant-time guarantees. Treat as high-risk; ask before changing.
2. **`IChronicle` interface** — abstracts the Chronicle backend. Breaking this interface breaks the dispatch path.
3. **`engine/actions.ts`** — the large `ActionRegistry`. Adding actions is fine; renaming/removing actions is a breaking API change across all examples.
4. **`package.json` scripts** — many test scripts are referenced by CI and docs; renaming breaks tooling.
5. **`tsconfig.json` strict mode** — do not relax `strict: true` to silence errors; fix the errors.
6. **License headers** — preserve Apache 2.0 headers on source files.
7. **`core/StorageAdapter.ts` interface** — breaking this interface breaks all storage adapters. Add new methods with defaults.

## Definition of done

A change is complete when **all** of the following hold:

- [ ] `npx tsc --noEmit` passes (strict mode, no new errors)
- [ ] Relevant test category passes: `npm run test:quick` minimum; `npm run test:unit` for engine/core changes; `npm run test` for network/integration changes
- [ ] If you touched storage/persistence code: `npm run test:persistence` passes
- [ ] No new `console.log` left in production code (use `Emitter` events or `engine.debug = true`)
- [ ] Docs updated if behavior changed (README, `docs/`, `docs/action-reference/` as relevant)
- [ ] No secrets, no `.env` files, no large binary artifacts committed
- [ ] Commit message follows conventional-commits style
- [ ] Working tree clean (or only intended files staged)

## Known inconsistencies

- **E2E encryption is implemented but unwired.** `network/E2EEncryption.ts` uses a direct ECDH-derived AES-GCM session key; HKDF is currently unused. It is not imported by any generic sync/peer path (`PeerConnection`, `HybridPeerManager`, `MessageCodec`, `AuthoritativeServer`). `MessageCodec` reserves `FLAG_ENCRYPTED` and throws "Encryption not yet implemented" when set. Retained Cuttle crypto tests exercise it; active Cuttle multiplayer uses authoritative per-player views. This is **intentional**, not a bug — wiring it into the network path is deferred to the phase-3 wallet-to-wallet workstream (see Constraints #1).
- **The relay is unauthenticated by design.** `cli/commands/relay.ts` runs `UniversalRelayServer`, which accepts connections and `room:join` with no auth. Peer-identity/TOFU and room-password auth live in separate server classes, not the relay. Relay hardening is deferred to phase-3 alongside E2E wiring.

## Quick orientation for new sessions

1. Start with this guide and [the architecture overview](docs/architecture/index.md).
2. Run `npm run test:quick` to confirm the environment works.
3. Follow the [Quick Start](docs/quick-start.md) to play a game. For AI adapters, see [MCP](docs/ai/mcp.md), [RL environments](docs/ai/rl-environments.md), and the [Python bridge](docs/ai/python-bridge.md).
4. For game concepts: [How HyperToken works](docs/concepts/index.md). For Engine action questions: `docs/action-reference/` (its index is checked against the registry).
5. For networking questions: `network/` source.

## Repository Map

Generated codemaps (`codemap.md`) are git-ignored, so a fresh clone has none.
When a local root `codemap.md` exists, read it before working on any task to understand:
- Project architecture and entry points
- Directory responsibilities and design patterns
- Data flow and integration points between modules

For deep work on a specific folder, also read that folder's `codemap.md` if present.
Codemaps can lag behind the code; the maintained references are
[the architecture overview](docs/architecture/index.md) and the documentation site.

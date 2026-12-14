# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Prior to 0.3.0 the project did not maintain a changelog; earlier history is
available via `git log`.

## [Unreleased]

### Added
- `game.debugReplay()` steps through verified decision boundaries, shows the
  host position and each seat's observation, and forks playable alternatives.
- `simulateBatch()` runs reproducible ranges of independent matches, reports
  results and win counts, and can retain replay records for unfinished cases.
- `simulateMatch()` runs one match through checked moves with a decision
  budget, private seat observations, and independent agent randomness.
  `match.status()` reads public turn or outcome information without a seat.
- Recorded matches keep their decision prefix across forks, snapshots, saves,
  and compaction. Replay checks setup and every accepted decision for
  divergence in the position, random cursor, observations, or rule outcome.
- Matches created with `{ record: true }` can export a versioned JSON record
  of setup inputs, seed, and accepted decisions. `game.replay()` rechecks
  and applies those decisions through the same game rules.
- Defined games can use a match-owned random stream in setup, moves, and
  rules. An explicit seed reproduces draws, and forks and saves preserve the
  current cursor. Rejected moves don't consume randomness.
- Games can define player observations with a private view per seat, public
  turn or result information, and a finite legal move list. `match.observe(player)`
  reads one committed position. Play rechecks the list before validation.
- `match.forPlayer(player)` binds a session to one seat. Its `observe()` and
  `play(move)` methods keep the Engine, rule names and diagnostic messages
  on the host.
- Human, MCP and RL adapters share player sessions and reject stale choices.
  They expose labelled menus, MCP tools, or fixed-size numeric observations
  with action masks and rewards. `createPlayerMcpServer()` serves one seat.
- `defineGame()` creates independent matches with typed moves and automatic
  rules. `play()` and `playChecked()` stage the whole move before one position
  update. `playChecked()` reports acceptance, rejection, or execution failure.
- Matches can fork, restore snapshots, and resume adapter saves with the
  matching game ID and version. The definition's `install` hook registers
  fresh policies and observers on every reconstructed Engine.
- `EngineOptions.localActions` scopes action handlers to an Engine and its forks.
- Restored the AI interfaces for Gym-style, turn-based AEC, and simultaneous
  environments, plus ONNX inference, the WebSocket bridge, and its Python client.
- Restored Poker, Hanabi, Coup, Liar’s Dice, and Prisoner’s Dilemma examples.

### Changed
- Updated the Automerge dependency to 3.5.0. Defined games now commit changes
  to the settled position without rewriting unchanged data such as decks.
- Reorganized the documentation around building TypeScript card and board games
  for humans, LLMs over MCP, and reinforcement-learning agents. Document state,
  sync, and multiplayer are now covered in an advanced section.
- The package now ships a TypeScript-built ESM runtime with root and documented
  deep `.js` exports, declaration files, a restrictive npm files allowlist, and
  isolated `release:check` package smoke coverage.
- Token-set loading is available from the public root entrypoint through
  `loadTokenSetJSON(url, fetchImpl?)`; profiling remains explicit through
  `EngineOptions.profiler` rather than automatic global injection.

### Fixed
- Cuttle's authoritative server sends a projection per recipient, binds seats
  to live connections, rejects client attempts to run administrative commands,
  and uses cryptographic randomness for shuffling.

### Removed
- Retired the Watershed example.

## [0.4.0] - 2026-08-05

### Removed
- **Rust→WASM core removed; engine is now TypeScript-only.** Deleted `core-rs/`
  (Rust source, `Cargo.toml`, `build.sh`, `pkg/`), `core/WasmBridge.ts`,
  `core/WasmChronicleAdapter.ts`, `engine/WasmManager.ts`, and the WASM test
  files (`test/testWasmBridge.ts`, `test/testChronicleIncremental.ts`,
  `test/audit-parity.js`). The `disableWasm` option was removed from the
  `Engine`. All actions now route through the single TypeScript `ActionRegistry`
  path, which mutates the Automerge Chronicle via `session.change()`. The
  `ActionProfiler` is available through explicit `EngineOptions.profiler`
  injection; callers may pass `globalProfiler` from `benchmark/ActionProfiler.js`.
  The pre-removal state is preserved at the git tag `pre-rust-removal`.

### Changed
- **Chronicle-incremental parity coverage.** `test/testChronicleIncremental.ts`
  covers all 42 WASM-routed actions (plus the 5 TS-routed token ops) with
  TS/WASM behavioral-parity tests; the parity audit (`test/audit-parity.js`
  check [4]) is green and `npm run verify` passes. Suite is now 68 tests.
- **Four TS/WASM divergence closures:**
  - **Shuffle RNG unified.** Rust now uses the same mulberry32 PRNG as TS
    (`core-rs/src/utils.rs`: `Mulberry32`, `js_to_uint32`, `batch_seed_hash`;
    `core-rs/src/parallel.rs` uses it for batch shuffles), so
    `stack:shuffle`, `source:shuffle`, `space:shuffleZone` and
    `tokens:shuffle` produce byte-identical orders for the same seed. Parity
    tests tightened from membership to exact-order assertions.
  - **Token ops de-listed from WASM.** `token:transform/attach/detach/merge/
    split` now route through the TS `ActionRegistry` on both paths
    (`WasmManager.WASM_ACTIONS`: 47 → 42), eliminating their structural
    divergences. Parity tests assert byte-identical TS shapes.
  - **Space locks persisted in the CRDT doc.** `core/Space.ts` stores locks as
    `_lock:{zone}` boolean keys inside `zones` (mirroring Rust), replacing the
    in-memory `_lockedZones` set. Locks survive persist/resume and sync
    between peers; `test/testEngine.js` gained 4 lock tests.
  - **Edge-case validation aligned to Rust.** `core/Stack.ts`
    (`cut`/`insertAt`/`removeAt`) and `core/Source.ts` (`draw`/`burn`) throw on
    out-of-bounds positions / overdraw instead of clamping; parity tests cover
    throw-agreement plus the `rotate_left` boundary no-ops.
  - Accepted residual divergences (documented in tests): Rust enforces locks
    only on `place`/`move`/`remove`/`flip` (`clearZone`/`shuffleZone`/
    `transferZone` ignore them); non-integer stack positions coerce to `usize`
    on WASM while TS throws; TS writes `source.seed` but Rust does not; Rust
    `read_zones` exports `_lock:*` keys as zero-length lists; the WASM
    `Source.shuffle` mirror parses seed strings via `parse::<i32>()`
    (extreme/non-numeric seeds silently store `null` while TS stores the raw
    number); batch token-op tests assert ids/counts only — full token shapes
    diverge (Rust serde adds label/group nulls) and function predicates are
    TS-only.

### Planned
- Game module contract (`GameDefinition`) formalizing the per-game action
  surface, state schema, phases, and win/loss hooks.
- Hidden-information generalization: player-owned `secret:` slices with reveal
  semantics, lifting the cuttle encrypted-hand pattern to an engine-level
  capability.
- Hybrid fast-path sync: authoritative ordering lane for real-time games on
  top of the CRDT substrate, with delta-level sync and a documented decision
  matrix (P2P CRDT vs host-authoritative).

## [0.3.0] - 2026-08-04

### Added
- **Full agent action surface routed through WASM.** The agent category
  (`agent:create`, `agent:transferToken`, `agent:trade`, `agent:steal`,
  `agent:discard`, ...) now dispatches through the Rust `ActionDispatcher`
  with TypeScript fallback, closing the largest remaining TS/WASM parity gap.
  Includes Rust `trade` and `discard` implementations.
- **WASM init and CRDT sync hardening.** Silent WASM initialization failure
  paths fixed; the sync handshake no longer suppresses in-flight sync
  responses, so CRDT sync completes reliably on WASM-enabled engines.
- **Engine component test repairs.** Fixed 13 pre-existing failures in the
  engine-components suite: dead `test:action` fixture actions, stale
  assertions, and the `engine._agents` no-op getter bug (also present in
  blackjack).
- **Cuttle migrated to `game:setState`.** Example game state writes now flow
  through `engine.dispatch()` instead of raw `session.change()`, matching the
  engine refactor conventions.
- **Verification gate.**
  - `test/run-all.js` — runs every test file sequentially, survives
    per-file failures, prints a per-category summary, and exits nonzero only
    when something failed. Replaces the `&&`-chained `npm run test` that
    aborted at the first failure and silently skipped the remaining suites.
  - `test/audit-parity.js` — parity audit checking the action registry count
    against the action docs, verifying every WASM-routed action has a Rust
    handler and chronicle-incremental test coverage, and validating the
    documented field-level method count.
  - `npm run verify` — `tsc --noEmit` + full test suite + parity audit in one
    command.
  - Gitea Actions workflow (`.gitea/workflows/ci.yml`) running `npm run
    verify` on push and pull requests.

### Fixed
- Landing page: live showcase links, canonical URL, action count (77 → 81),
  `token:merge` example payload key, invalid HTML in the showcase block, and
  restored footer links.
- `Source.draw`/`Source.burn` passed a negative `splice` index to the
  Automerge proxy, which rejects negative indices — every source draw/burn
  threw on the TypeScript path. Now computes a non-negative start index
  (mirrors `Stack._drawMany`).

### Changed
- Version bumped 0.2.0 → 0.3.0.

[0.4.0]: https://git.carpocratian.org/sibyl/hypertoken
[0.3.0]: https://git.carpocratian.org/sibyl/hypertoken

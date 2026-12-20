# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Prior to 0.3.0 the project did not maintain a changelog; earlier history is
available via `git log`.

## [Unreleased]

### Added
- Experimental `/model` helpers for immutable tokens, provenance, ordered
  collections, zones and draw pools. They work on plain position data.
- `engine.observeAction()` subscribes to committed actions in descending
  priority order and returns an unsubscribe function.
- Host JSON diagnostics identify invalid nested fields. The executable
  Beacon guide demonstrates private decisions and inferred game types.
- Token-set loaders return detached, frozen plain data usable in game positions.
- `game.create()` and `simulateBatch()` accept `backend: "memory"` for
  disposable games and RL episodes. They use the same checked moves and
  private observations as document matches. Replay a recorded episode with
  `game.replay()` to get a verified, saveable match. Games that use
  `install(engine)` require the default document backend.
- `observations.privateTurns` limits each player's turn list to their own
  eligibility, including when building legal moves. The host retains the
  full schedule. `GameSetupContext.seed` lets setup reproduce an existing
  seed-to-deal mapping without consuming a managed draw.
- `RoomAuthoritativeServer` accepts asynchronous Engine factories. Subclasses
  can queue membership changes with decisions, dispatch through a player
  adapter and bind a replacement Engine for a rematch.
- `SessionGym` in `hypertoken-monorepo/rl` hosts one policy for an entire
  episode. `resetResult()` returns setup rewards, terminal flags and info
  even when no move is possible. `reset()` returns the observation alone.
- `SessionParallel` in `hypertoken-monorepo/rl` hosts simultaneous rounds.
  It validates all policy choices against the opening menus before submitting
  them, and returns observations, rewards and infos only at round boundaries.
- `SessionAEC` in `hypertoken-monorepo/rl` hosts a turn-based episode
  using one RL adapter per player. It owns the match, selects the first
  eligible seat with choices and handles rewards, infos and cleanup. Rewards and infos come
  from the same `RLPlayerOptions` as a single seat. With a custom `reward`,
  every seat collects its signal once per accepted step, including waiting
  seats.
- A one-file Node and browser quick start, game API reference, migration
  guide and worked examples for testing privacy and recovering a failed
  simulation. Package checks now compile and run the tutorials, play an MCP
  seat over stdio and check the browser quick start.
- A seeded conformance suite checks gameplay, private player views, continuation
  and verified replay against a record from 0.8. Package checks compare Node
  with the browser module in headless Chrome with IndexedDB.
- Game benchmarks compare simulation, recording, replay and debugger timings
  across revisions while checking that every recorded decision agrees.
- `hypertoken-monorepo/browser` ships the game API as a standalone ES module
  with embedded WASM. Browser-aware bundlers select it at the package root.
- `CompiledGame` names the result of `defineGame()`. TypeScript tracks player
  projections, recording, payload-free moves, frozen callback data and MCP
  responses. Check `match.recording` after restoring or resuming a match.
- Host matches expose `whenIdle()`, `compact()`, and idempotent `close()`.
- `game.debugReplay()` steps through verified decision boundaries, shows the
  host position and each seat's observation, and forks playable alternatives.
- `simulateBatch()` runs reproducible ranges of independent matches, reports
  results and win counts, and can retain replay records for unfinished cases.
- `simulateMatch()` runs one match through checked moves with a decision
  budget, private seat observations, and independent agent randomness.
  `match.status()` reads the full host schedule or outcome without a seat.
- Recorded matches keep their decision prefix across forks, snapshots, saves,
  and compaction. Replay checks setup and every accepted decision for
  divergence in the position, random cursor, observations, or rule outcome.
- Matches created with `{ record: true }` can export a versioned JSON record
  of setup inputs, seed, and accepted decisions. `game.replay()` rechecks
  and applies those decisions through the same game rules.
- Defined games can use a match-owned random stream in setup, moves, and
  rules. An explicit seed reproduces draws, and forks and saves preserve the
  current cursor. Rejected moves don't consume randomness.
- Games can define player observations with a private view per seat,
  turn or result information, and a finite legal move list. `match.observe(player)`
  reads one committed position. Play rechecks the list before validation.
- `match.forPlayer(player)` binds a session to one seat. Its `observe()` and
  `play(move)` methods keep the Engine, rule names and diagnostic messages
  on the host.
- Human, MCP and RL adapters share player sessions and reject stale choices.
  They expose labelled menus, MCP tools, or fixed-size numeric observations
  with action masks and rewards. `createPlayerMcpServer()` serves one seat.
- An RL frame's reward covers what the seat earned since its previous frame:
  `reward({ before, after })` compares two of its observations. The default
  `terminalReward`, exported from `/rl`, gives the result once. An optional
  `info({ before, after })` receives the same transition as `reward`.
  Hosts can bind a seat with `{ fromStart: true }` to include setup in the
  first frame. In that frame `before` is absent.
- `defineGame()` creates independent matches with typed moves and automatic
  rules. `play()` and `playChecked()` stage the whole move before one position
  update. `playChecked()` reports acceptance, rejection, or execution failure.
- Matches can fork, restore snapshots, and resume adapter saves with the
  matching game ID and version. The definition's `install` hook registers
  fresh observers on every reconstructed Engine.
- `EngineOptions.localActions` scopes action handlers to an Engine and its forks.
- Restored the AI interfaces for Gym-style, turn-based AEC, and simultaneous
  environments, plus ONNX inference, the WebSocket bridge, and its Python client.
- Restored Poker, Hanabi, Coup, Liar’s Dice, and Prisoner’s Dilemma examples.

### Changed
- Node.js 20 or newer is required. The updated MCP SDK, WebSocket library
  and locked dependencies address the production dependency audit findings.
- The documentation starts from *How HyperToken works*, a conceptual guide
  that follows a game from definition to verified replay, and labels the
  Engine pages as advanced. `docs/action-reference/` is now the single
  Engine action reference, with new batch and source pages. The older
  uppercase guides in `docs/` and `engine/ACTIONS*.md` were folded into the
  documentation site; `docs/TESTING.md` remains the contributor guide and
  benchmark results moved to `test/BENCHMARKS.md`.
- `release:check` and `test:package` require `CHROME_BIN`. The verification
  workflow now lives in `.forgejo/workflows/ci.yml` and uses Node 20 and
  Chromium. For a local smoke check without a browser, use
  `npm run test:package -- --node-only`.
- Memory episodes run the shared decision lifecycle without allocating
  a document Engine. Async agent choices track accepted decisions and
  external changes independently of undo history.
- Opt into the replicated turn loop with `await engine.enableGameLoop()`.
  `new RuleEngine(engine)` now includes the queue in `engine.whenIdle()`.
- Experimental `ONNXAgent` chooses masked policy slots or legal menu indices.
  Stochastic choices require an independent source of randomness.
- All eight reference training environments now default to in-memory episodes.
  Pass `backend: "document"` in the environment configuration or `--backend document`
  to the Python bridge to use a document. `game.create()` and `simulateBatch()`
  still default to `"document"`.
- `defineGame()` reuses validated positions and seat menus within a document
  revision. Keep observation callbacks deterministic and free of side effects.
  Public reads remain detached and frozen. Match setup uses fewer document
  writes, and recording and replay share the position encoding with storage.
- All four Cuttle variants use `await cuttle.create({ variant }, { seed })`
  and typed moves in place of the mutable `CuttleGame` class. The terminal,
  browser, authoritative rooms, classic MCP and AEC, simulation and replay
  share the same definition. `cuttle_pick_action` requires both `menuId`
  and `index`. Room commands require the connection's current `menuId`.
- Blackjack now uses one `blackjack` definition for the terminal, browser,
  bots, MCP, simulation and both training hosts. Replace the separate
  game classes with `await blackjack.create(options, { seed })` for one
  round and `nextBlackjackRound(match.state, wagers)` for continuation.
  The local two-seat server sends only private menus. `blackjack_play`
  accepts any displayed move, including insurance and split. Gym and AEC
  keep their respective policy layouts, timing and rewards.
- Prisoner’s Dilemma now uses one `prisonersDilemma` definition for player
  sessions, strategy tournaments, parallel training and verified replay.
  `runTournament` accepts seeded simulation agents. `PrisonersDilemmaParallel`
  requires both actions instead of silently cooperating for an absent player.
  Use `await env.close()` to release the match.
- Poker's terminal, Heads Up browser, bots, player adapters, simulation
  and training now use one `poker` definition. Replace `new PokerGame()`
  with `await poker.create(options, { seed })` for one hand. Use
  `nextPokerHand(hand.state)` to rotate the button and carry stacks.
  The six- and ten-slot policies keep their historical IDs. Self-play
  policies receive a seeded random function; await `VectorizedPoker.close()`.
- Hanabi now uses one `hanabi` definition for player adapters, simulation,
  training and verified replay. Use `hanabi.create({ numPlayers }, { seed })`
  and typed `play`, `discard` and `hint` moves instead of `new HanabiGame()`.
  `hanabiRL()` and `hanabiActionId()` replace `encodeAction`, `decodeAction`
  and `getActionSpaceSize`; the unused `rainbow` option is gone. Card
  exclusions are now arrays. Seeded deals, features, action slots and the
  shared score reward match the previous game. A single RL seat now also
  collects the points that teammates score between its turns.
- Defined games store the position and random cursor as one immutable JSON
  value in `doc.game`, and each recorded decision as one immutable entry.
  A changed position is a single document operation, and merging concurrent
  branches keeps one branch's position with its own cursor. Each document
  revision is parsed once and shared by status checks, seat observations and
  move validation. Reference-game training episodes run about three times
  faster than when each field was stored separately, and a 1,000-move match
  saves at a third of the size.
- Replace a defined match's position with its local `game:setPosition`
  action, `{ value, cursor? }`, not `game:setState`. Documents saved by
  earlier builds of a defined game don't load.
- Coup now uses one `coup` definition for the Ouster browser, player
  adapters, bots, training, simulation and replay. Use `coup.create(options,
  { seed })` and typed moves instead of `new CoupGame()` and action strings.
  `createCoupBot(style)` takes its evidence from a seat's view. Seeded deals,
  challenge outcomes and the 40 policy slots match the previous game.
- `BlackjackAEC`, `CoupAEC`, `HanabiAEC`, `LiarsDiceAEC` and `PokerAEC` share `SessionAEC`. All six
  reference games and their conformance tests run against an isolated
  package installation.
- Liar’s Dice now uses one `liarsDice` definition for browser play, bots,
  player adapters, training and replay. Use `await liarsDice.create(options,
  { seed })` and typed `bid` and `liar` moves in place of the example's
  `LiarsDiceGame` class and action strings. Seeded rolls and RL action IDs
  match the previous game.
- AEC environments can release a match asynchronously. Await `env.close()`;
  the bridge waits for cleanup before acknowledging `close`.
- Defined games reject non-JSON data before it can be silently converted.
  Setup receives detached inputs even when recording is off.
- `Engine.apply()` is now a protected dispatch hook. Each `game:play` must
  own its public dispatch, history entry, event and policy evaluation.
  A handler's `context.mutate()` expires when that handler settles.
- Updated the Automerge dependency to 3.5.0.
- Reorganized the documentation around building TypeScript card and board games
  for humans, LLMs over MCP, and reinforcement-learning agents. Document state,
  sync, and multiplayer are now covered in an advanced section.
- **Breaking:** the package root now exports the game API. Replace deep `.js`
  imports with `/engine`, `/storage`, `/storage/filesystem`, `/storage/indexeddb`,
  `/network`, `/mcp`, `/rl`, or `/browser`. Engine primitives, token-set loaders
  and checkpoint attestation moved to `/engine`; sync moved to `/network`.
- `install(engine)` must finish synchronously. Use a block body to register
  handlers without returning a value.

### Fixed
- Batch token actions now use the `_rev`, `_merged` and `_split` flags from
  `IToken`. Move any flags previously kept in `rev`, `merged` or `split` to
  the corresponding underscore-prefixed fields.
- `game:setState` now rejects writes to a defined match's position, definition
  and replay record before the document changes.
- `SessionAEC` skips empty menus in host priority order and releases stalled
  or failed episodes without publishing partial transitions.
- `game.create()` rejects non-boolean recording options before setup.
- Removing a second Jack in multiplayer Cuttle can no longer assign a
  point card to a negative seat. A private Seven stays out of public logs
  and training infos. Rematches invalidate previous menus, even on an
  identical deal.
- `SessionAEC` reports terminal rewards and infos even if setup ends a
  game. A private move that leaves a waiting seat's frame unchanged no
  longer pays the same reward twice. Each seat's `info` transition is
  independent of how often the host reads it.
- Poker's optional shaping compares the actual board and bets before
  and after a decision. It no longer scores a previous bet again when an
  opponent ends the hand. A split pot counts as a draw even with shaping.
- A Hanabi hint that matches no card is rejected before it can mark the
  target's other cards as excluded.
- The `/rl` source entry point marks type-only exports explicitly so the
  checkout's TypeScript loader can load the same imports as an installed game.
- The offline package check now works after `npm ci` with a fresh cache.
  CI verifies the packed consumer, including the CLI and documented actions.
- The stress test now fails on dispatch errors, lost cards or unbounded
  checkpoint retention and measures the full 1,000-action workload.
- The performance runner now waits for asynchronous benchmarks before reporting results.
- Installing a read-only Rule Engine preserves the recording. A `once`
  claim still writes replicated state and invalidates the record.
- Failed forks, snapshot restores and storage resumes release their new Engines.
- A delayed storage load cannot overwrite decisions made while it was pending.
- Cuttle's authoritative server sends a projection per recipient, binds seats
  to live connections, rejects client attempts to run administrative commands,
  and uses cryptographic randomness for shuffling.

### Removed
- The legacy `Agent` and `Policy` classes, `registerPolicy()` and
  `ONNXAgent.think()`. Use seat policies and explicit action observers.
  Replicated `agent:*` actions remain available.
- Removed Cuttle's global action registrations. Retired CRDT snapshot
  tests use local handlers on their own Engines.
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

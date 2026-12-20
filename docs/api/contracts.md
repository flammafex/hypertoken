# Framework contracts for 1.0

Define the game once. Change who plays it, where it runs, and how it is
observed without changing what the game means.

For the ideas behind these contracts, read [How HyperToken works](../concepts/index.md).
This is the compatibility target for 1.0. During 1.x, changes to the stable
interfaces should preserve existing calls and documented game behavior.
Incompatible changes require a new major version. The
[Game API](game-api.md) gives signatures and the [migration guide](migration.md)
covers changes from earlier builds.

## Choose a surface

| Maturity | What it covers |
| --- | --- |
| **Stable for 1.0** | The root [game API](game-api.md) and its types, the equivalent `/browser` module, [storage adapters](storage-api.md), and the [session-based RL hosts](../ai/rl-environments.md) `SessionGym`, `SessionAEC` and `SessionParallel` with their options, transitions, masks and results. |
| **Advanced** | `/engine`: direct Engine or Chronicle access, registry actions, replicated containers, history, `GameLoop`, `RuleEngine`, observers and scripts. The document host exposes `engine` and accepts `install(engine)`; using those facilities couples a game to the document backend. The lower-level `/rl` environment base classes are extension points. |
| **Experimental** | [Plain-data modeling helpers](model.md) in `/model` and [ONNX inference](../ai/onnx-export.md) in `/rl`. These can evolve independently of game definitions and player sessions. |
| **Separate integrations** | [Networking and server protocols](network-api.md), the [MCP server](../ai/mcp.md), [Python bridge](../ai/python-bridge.md), CLI, and example-specific clients, encodings and bots. Check the client and host versions together. |

The stable runtime entry points are `defineGame`, `createHumanAdapter`,
`createMcpAdapter`, `createRLAdapter`, `simulateMatch`, `simulateBatch` and
`GameReplayDivergenceError`. Use [published paths](index.md#package-imports).
An internal module's filename, a diagnostic message's wording and the byte
layout of a saved document are not game contracts.

## What a decision means

1. **Define the choices.** A definition owns setup, named moves, validation
   and automatic consequences. Add `observations` to play through a seat or
   run a simulation. The shared player interfaces target a finite, ordered
   menu of complete commands. Two moves with the same name can carry different
   payloads. A UI index or policy slot is meaningful only with its menu.
2. **Check and settle one move.** `playChecked` distinguishes acceptance,
   rejection and execution failure. Moves and rules work on frozen inputs
   and return complete [plain-data positions](../examples/custom-game.md#game-data).
   Settle required rules before committing the position, random cursor and
   optional record entry together. Rejected or failed resolution publishes
   none of those staged changes. This guarantee does not roll back external
   side effects or unrelated Engine writes.
3. **Keep the host and seat distinct.** Bind a player with `forPlayer(id)`.
   The session exposes a frozen observation and a restricted play result.
   The host owns the roster, full position, diagnostics, seed, records and
   saves. Active players are visible by default; use `privateTurns` when
   even eligibility is secret. Check the view, labels, legal choices and
   reward signals for [information leaks](../testing-games.md#check-privacy-and-rejection).
4. **Recheck pending choices.** Adapters compare the current seat projection
   with the offered menu before submitting a selection. A hidden change that
   leaves the projection identical does not reveal itself through the menu ID.
   The host rejects an outstanding simulation choice if the match advances,
   even on an accepted move that leaves the position unchanged.

## Repeat or continue a game

With the same deterministic definition, inputs, uint32 seed and accepted decisions, both
[backends](game-api.md#choose-a-backend) must agree on positions, legal
menus, observations, outcomes and replay checkpoints. Use the callback's
`mulberry32-v1` stream for game randomness in setup, move application and
rules. A simulation agent gets its own scoped stream per seat and returns a
menu index. The simulation follows the first active player
with choices, counts accepted decisions against the budget and reports a
stall if nobody can act. An absolute batch index can be rerun on its own.

| Goal | Host operation |
| --- | --- |
| Play, inspect or train | `GameEpisode` is the common interface. `game.create()` and `simulateBatch()` default to `"document"`. Disposable memory matches reject `install` before setup. A custom training host's factory picks its backend; all eight reference environments default to memory. |
| Branch or save | A document `GameInstance` adds `fork()`, `snapshot()`, `persist()` and `compact()`. Wait for `whenIdle()`. Restore a snapshot or resume a save with a compatible definition, then bind new sessions. A fork, restore, resume or content-preserving compaction keeps the cursor and recorded prefix. |
| Verify a history | Opt into `record: true`, export before closing, then use `game.replay()` or `game.debugReplay()`. Both accept records from either backend and reconstruct document matches. Replay verifies setup and accepted decisions, including no-ops, against semantic checkpoints and the ordered rule trace. |

Keep the definition available with its `id` and `version`. Change the
definition version for incompatible rules or data. [Record v2](../concepts/deterministic-replay.md#what-replay-verifies)
contains replay evidence; v1 is rejected. A snapshot or storage save
continues a position without re-executing its history. Package, game,
record, random algorithm, storage and protocol versions are
[independent](migration.md#check-saved-data-and-records).

## Train against the same rules

`createRLAdapter` binds a live seat. `RLTransition` compares observations of
that same seat, so rewards can include changes while waiting. A `fromStart`
binding includes setup in its first frame and has no `before` observation.
Read each reward once. Policy slots must be unique and legal in that frame.

The session hosts own reset, stepping and cleanup. Await each operation and
close the host when done. Use `SessionGym.resetResult()` for an opening
reward or immediate finish. `SessionAEC` skips empty menus and publishes
each complete transition to all seats. `SessionParallel` captures every
choice before submitting any; the definition must keep the remaining
choices legal. A failed transition ends the episode. Start a new one with
`reset()`; earlier accepted moves remain committed.

## How the contracts are checked

The release check runs strict TypeScript, the functional suite and an
isolated installation. The source, installed Node entry point and installed
browser module must agree with independent historical fixtures. Headless
Chrome runs the browser guides and exercises IndexedDB save and recovery.
See [contributing](../contributing.md#verify-the-guides) and the release
candidate procedure in `docs/TESTING.md`.

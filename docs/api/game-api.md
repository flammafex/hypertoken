# Game API

Import from `hypertoken-monorepo` or the [browser module](../browser/index.md).
For a runnable example, start with [one file](../quick-start.md#build-a-game).

## Define a game

`defineGame(definition)` returns a reusable `CompiledGame`. A definition
describes the rules; each match owns a separate position. In TypeScript,
`GameDefinition<State, Moves, Options, View>` and `CompiledGame` use the same
four parameters:

| Parameter | Meaning |
| --- | --- |
| `State` | Complete host position, a [plain JSON object](../examples/custom-game.md#game-data). |
| `Moves` | Map of names to payload types, e.g. `{ take: { count: number }; pass: void }`. `GameMove<Moves>` is one command. |
| `Options` | Input to setup. Defaults to `void`. |
| `View` | What one seat can see. Defaults to `never` for games without observations. |

Give the definition a stable `id` and a positive integer `version` (default
`1`). The following callbacks belong to the definition:

| Callback | Return value and timing |
| --- | --- |
| `setup(options, { random, seed })` | Initial position. Synchronous. Runs on creation and replay with the host's uint32 seed. |
| `moves[name].validate({ state, player, reject }, payload)` | Optional boolean check. May be async. |
| `moves[name].apply({ state, player, random, reject }, payload)` | Complete next position. May be async. |
| `rules[i].resolve({ state, player, move, random, reject })` | Complete next position or `undefined` to skip. May be async. Each rule needs a unique `name`. |
| `observations` | Pure, synchronous `players`, `status`, `view` and `legalMoves` callbacks. Results may be reused within one revision. [Signatures and example](../examples/custom-game.md#player-observations). |
| `install(engine)` | Optional synchronous host hook for fresh listeners, [action observers](engine-api.md#observe-committed-actions) or a [Rule Engine](../architecture/rule-engine.md) on each new Engine, including reconstruction. Requires the document backend. |

Moves and rules receive frozen values. `reject(message)` refuses the entire
move. A rule that fires restarts evaluation from the first rule; the limit
is 64 firings per move. The settled position and random cursor commit together.
Use [`random.next()`, `random.int(bound)` and `random.shuffle(items)`](../examples/custom-game.md#managed-randomness)
only during their callback. Reading `GameSetupContext.seed` does not consume a
draw. Use it to reproduce an existing seed-to-layout mapping, as in
[Cuttle](../examples/cuttle.md#follow-a-private-seven).

## Start or reconstruct a match

| Call on the compiled game | Result |
| --- | --- |
| `await game.create(options, { seed, record, backend })` | Fresh match. The second argument and its fields are optional. `seed` is a uint32; `record` must be a boolean (default `false`) and `backend` defaults to `"document"`. Invalid options reject before setup. Use `undefined` for absent options. |
| `game.restore(snapshot)` | New match with the snapshot's position, cursor and local Engine history. Synchronous. |
| `await game.resume(storage, name)` | New match from a stored document, or `null` if missing. The name defaults to `"autosave"`. |
| `await game.replay(record)` | New recorded match after verifying setup and every accepted decision. Pass the parsed record. |
| `await game.debugReplay(record)` | Host debugger at boundary zero, after setup. Verifies later decisions as you move forward. |

Restore and resume require a compatible definition and skip setup. All
reconstructed matches need fresh player sessions and adapters.

## Choose a backend

`GameBackend` is `"document"` or `"memory"`. Choose it when creating a
match or [batch](#simulation-and-replay). `simulateMatch()` uses the
supplied match. Both backends run the same checked moves, rules, random
streams and seat projections.

- **Document** (default for `game.create()` and `simulateBatch()`):
  `GameInstance` adds an Engine, local action history, `fork()`, `snapshot()`,
  `persist()` and `compact()` to the common host API. Use it for live rooms
  and games with `install(engine)`.
- **Memory**: `GameEpisode` keeps the current position and cursor for a
  disposable run. This is the default for the
  [reference training environments](../ai/rl-environments.md#train-in-memory).
  With `record: true`, it also retains the accepted decisions.
  Export the record before closing. `game.replay(record)` verifies it and
  returns a **document** match that can continue, fork or save.
  A definition with `install` fails before setup in memory mode.

When the backend is chosen at runtime, TypeScript exposes the common
`GameEpisode<State, Moves, View, Recorded>` surface. The backend is a
host choice; it isn't part of the setup inputs or portable record.

## Host match

Keep the match, its full state, diagnostics, seeds, saves and records on
the host. The following members apply to both backends unless marked
**document only**.

| Member | Contract |
| --- | --- |
| `state`, `seed` | A detached, mutable copy of the current position and the original seed. Editing the copy does not play a move. |
| `await play(player, move)` | Resolves with `void` on success; throws on rejection or failure. |
| `await playChecked(player, move)` | Returns a [move outcome](../examples/custom-game.md#handle-the-result): `accepted`, `rejected` or `failed`. |
| `status()`, `observe(player)`, `forPlayer(player)` | Canonical host schedule or outcome, frozen seat observation, or bound player session. Require `observations`. The optional Engine `GameLoop` is not part of defined-game play. |
| `recording`, `exportRecord()` | Enable recording at creation. Check `match.recording` on dynamic, restored or resumed matches. Export returns a detached, frozen `GameRecord` and requires a valid journal. |
| `await whenIdle()` | Wait for current dispatches and the attached post-commit rule queue, including its cascades. Action observers are synchronous. Required game rules already settle inside play. |
| `engine` | **Document only.** The advanced host Engine. |
| `fork()` | **Document only.** Independent playable continuation with a new local action log. |
| `snapshot()` | **Document only.** Detached `GameSnapshot`, including local Engine history. |
| `await persist(storage, name, description)` | **Document only.** Save through a [storage adapter](storage-api.md). Name and description are optional. |
| `compact()` | **Document only.** Discard document and undo history at a [disconnected boundary](../persistence/compaction.md). Retains a valid recording. |
| `await close()` | Release this match and end session access. Safe to repeat. Close forks separately. |

Wait for a settled match before capturing, compacting or closing it.
[Continuation](../examples/custom-game.md#continue-a-match) preserves the
current position, random cursor and recorded prefix.

## Players and adapters

`match.forPlayer(id)` returns a `PlayerSession<View, Moves>`. Its `player`
is fixed. `observe()` returns `{ player, view, status, legalMoves }`.
`await session.play(move)` returns a [player outcome](../examples/custom-game.md#player-sessions)
without private rule traces or diagnostics.

By default every seat sees the full `status`. With
`observations.privateTurns: true`, a playing seat's `status.activePlayers`
is `[player]` if eligible and `[]` otherwise. `legalMoves` gets the same
filtered status. `match.status()` still lists all eligible seats in order,
and everyone sees the final `winners`. Choose the fields in `view` separately:
the option only filters `status`.

| Root function | Interaction |
| --- | --- |
| `createHumanAdapter(session, label?)` | `observe()` gives numbered choices. Call `await play(menuId, index)`. The optional `label` is a callback `(move, observation) => string` that names each choice. The default is the move type, followed by its JSON payload when there is one. |
| `createMcpAdapter(session, label?)` | `listTools()` and `await callTool(name, args)` for [`game_observe` and `game_play`](../ai/mcp.md#serve-a-player-session). The optional `label` callback has the same signature as the human adapter's. Check `isError` before reading the payload. |
| `createRLAdapter(session, options, binding?)` | `observe()` gives a [numeric frame and mask](../ai/rl-environments.md#control-one-seat). Pass `{ fromStart: true }` at match creation to include setup in the first reward. Call `await play(menuId, actionId)`. |

Keep each adapter alive between observation and play. After a stale selection,
read a new menu and choose again. See [all three at one table](../examples/custom-game.md#player-adapters).
For a whole training episode, `/rl` provides [SessionGym](../ai/rl-environments.md#host-one-policy)
for one decision maker, [SessionAEC](../ai/rl-environments.md#host-a-defined-game)
for turns and [SessionParallel](../ai/rl-environments.md#host-simultaneous-rounds)
for sealed, simultaneous rounds.

## Simulation and replay

- `await simulateMatch(match, { agents, maxDecisions, agentSeed })` advances
  the supplied match through checked play. Each [`SimulationAgent`](agent-api.md#simulation-agents)
  returns a legal-menu index. `agentSeed` defaults to `0`.
  [Stop reasons](../examples/custom-game.md#simulate-a-match).
- `await simulateBatch(game, options, { seed, count, maxDecisions, createAgents, startIndex, record, backend })`
  creates and closes independent matches. `startIndex` defaults to `0`.
  `record` accepts `false`, `true` or `"unfinished"`. [Report and reruns](../examples/custom-game.md#simulate-a-batch).
- `GameReplayDivergenceError` identifies the first mismatched `component`
  and zero-based `decisionIndex`, or `null` for setup. Use the
  [debugger](../concepts/deterministic-replay.md#step-through-a-record)
  to `seek`, `stepForward`, `stepBack` or `fork`. Close the debugger when done.

See [Test and debug a game](../testing-games.md) for a failing agent and recovery.

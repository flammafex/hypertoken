# Migrate an existing game

Start by updating imports and checking your code against the installed
declarations. Keep an older definition available while you verify any
records or saves you need to keep.

## Replace deep imports

Use the exact [package paths](index.md#package-imports), without `.js`.
Relative imports between your own compiled modules still use `.js`.

| Previous use | Import from |
| --- | --- |
| Game definition, player adapters, simulation and replay types | `hypertoken-monorepo` |
| Experimental plain-data tokens, ordered collections, zones and draw pools | `hypertoken-monorepo/model` |
| `Engine`, `Token`, `Stack`, `Space`, `Source`, `Chronicle`, `Emitter`, `RuleEngine`, action helpers and seeded utilities | `hypertoken-monorepo/engine` |
| `ConsensusCore`, transports, servers and codecs | `hypertoken-monorepo/network` |
| `StorageAdapter`, `MemoryAdapter` | `hypertoken-monorepo/storage` |
| `FilesystemAdapter` or `IndexedDBAdapter` | `hypertoken-monorepo/storage/filesystem` or `hypertoken-monorepo/storage/indexeddb` |
| `createPlayerMcpServer` or environment classes | `hypertoken-monorepo/mcp` or `hypertoken-monorepo/rl` |
| Browser game runtime | `hypertoken-monorepo/browser` |

Imports into `core/`, `dist/`, examples, benchmark helpers and CLI internals
are private. For a checkout, build before using the package name. For an
installed application, [pack the current checkout](../quick-start.md#install-in-a-separate-project)
if you need to test changes locally.

## Update game code

1. **Submit moves once.** Use `match.playChecked(player, move)` on the host
   or `session.play(move)` for one seat. For registry actions, replace direct
   `engine.apply(action)` calls with `await engine.dispatch(type, payload)`.
   `apply` is a protected execution hook. Inside an action handler use
   [the context's `mutate`](../action-reference/custom-actions.md) for nested writes.
2. **Return data.** Supply [plain JSON](../examples/custom-game.md#game-data)
   for setup options, positions, moves and views. Replace `Date` objects with
   strings or numbers, omit optional properties instead of assigning
   `undefined`, and avoid sparse arrays. Return a complete position from
   `apply` and fired rules. Don't mutate the frozen input.
3. **Keep setup and projections synchronous.** Fetch inputs before `create()`.
   Use `install(engine)` to attach runtime observers synchronously. Put
   required consequences in the definition's `rules`; observer writes can
   invalidate a recording.
4. **Declare capabilities.** A payload-free move uses `void`; omit the
   `payload` field. Specify `View` as the fourth `GameDefinition` parameter
   for a typed observation table. Without observations, TypeScript omits
   session and simulation access. For a dynamic recording choice, narrow
   with `if (match.recording)` before exporting.
5. **Check results at the right boundary.** Host results include diagnostics.
   Player results omit them. Narrow MCP replies on `isError`. Copy a
   read-only list before sorting or modifying it.

## Replace legacy agents and policies

| Removed or changed usage | Replacement |
| --- | --- |
| `Agent`, `IAgent`, `think(engine)`, or `run(engine)` | A [`SimulationAgent`](agent-api.md#simulation-agents) for simulation, or a `match.forPlayer(id)` session for a live seat. Choose from `legalMoves` and submit with `session.play(move)`; use `match.playChecked(id, move)` on the host. |
| `Policy` / `engine.registerPolicy(...)` for logging or notifications | `const unsubscribe = engine.observeAction(action => { /* notify */ }, { priority: 10 })`. Call `unsubscribe()` to remove it. To replace it, unsubscribe and register a new callback. |
| `registerPolicy(...)` for move validation or required consequences | Move validation into the definition's move and required consequences into `rules`. For a registry workflow, validate and apply required writes in the handler; use `dispatchChecked()` for a structured command outcome. |
| `new RuleEngine(engine)` followed by `engine.useRuleEngine(rules)` | Construct one `new RuleEngine(engine)`; its queue is already attached and included in `await engine.whenIdle()`. |
| `engine.loop` or assuming loop state exists at construction | For defined games use `match.status()`. For advanced registry play, `const loop = await engine.enableGameLoop(100)` initializes missing loop state without resetting existing state. Recorded matches reject the call. |

The [`agent:*` registry](../action-reference/agent-actions.md) is unchanged in
purpose: it stores replicated records for resources, tokens and other state.
It does not register bots or bind a player's seat.

[Action observers](engine-api.md#observe-committed-actions) are synchronous
post-commit notifications. They get frozen `{ id, type, timestamp }` metadata,
not the action's payload or result. Higher priorities run first, with ties
in registration order. Synchronous re-entry is guarded. Registration rejects
`async` functions; thrown errors or an unexpected promise go to
`engine:error`. An unexpected promise is not awaited. Use the
[Rule Engine](../architecture/rule-engine.md) for asynchronous follow-up work,
not mandatory effects. A `once` claim writes even if its sequence is read-only,
invalidating a recorded match's journal.

## Check saved data and records

| Identifier | What it controls |
| --- | --- |
| Package version | Which code, imports and declarations you install. |
| Game `id` and `version` | Which definition can interpret a position or record. Bump the definition version for incompatible changes to game data or rules. |
| Record `format` and `version` | `hypertoken.game-record` v2 contains replay evidence. V1 lacks checkpoints and cannot be verified by changing its version number. |
| Random algorithm | `mulberry32-v1` identifies the match stream. A saved game needs the algorithm, original seed and current cursor. |
| Storage version (`STORAGE_VERSION`) | The save format version that adapters stamp on each save. It is the saved-document format and does not identify a game's rules. |
| Service protocol | A client and its server must agree on their messages independently of these file formats. |

Keep old records paired with the definition that produced them. Run a
[verified replay](../concepts/deterministic-replay.md) to check the full
history. A [save or snapshot](../persistence/save-load.md) resumes a position
without replaying decisions. Neither a package upgrade nor a matching game
ID supplies missing random state or reconstructs an unrecorded decision log.

Before switching a host over, [test a private view, an illegal move and a
recorded continuation](../testing-games.md) with the new build.

## Port one game at a time

Use a decision that changes both public and private information as your
first end-to-end check. The checkout has seven worked examples:
[a Liar’s Dice challenge](../examples/liars-dice.md#what-a-seat-can-see),
[a private exchange in Coup](../examples/coup.md#follow-a-private-exchange),
[a Hanabi hint through a draw](../examples/hanabi.md#follow-a-hint-through-a-draw),
[a short all-in call in Poker](../examples/poker.md#follow-a-short-all-in-call),
[a sealed choice in Prisoner’s Dilemma](../examples/prisoners-dilemma.md#follow-a-sealed-choice),
[the next round of Blackjack](../examples/blackjack.md#carry-a-bankroll-across-rounds)
and [a private Seven in Cuttle](../examples/cuttle.md#follow-a-private-seven).

1. **Capture the old behavior first.** Save setup inputs, seeds, decisions,
   each seat's view and ordered choices, and any policy features, masks and
   rewards. Include a terminal turn. The `liarsDice09.ts`, `coup09.ts`,
   `hanabi09.ts`, `poker09.ts`, `prisonersDilemma09.ts`, `blackjack09.ts`
   and `cuttle09.ts` files under `test/fixtures/` come from the previous
   implementations, independently of the new replay code.
2. **Move the rules into one definition.** Put setup and draws in callbacks
   that use `random`. Preserve the draw order and mapping if seeds must match.
   Liar’s Dice rolls with `1 + Math.floor(random.next() * 6)`. Coup's old
   shuffler took one seed per shuffle, so it uses
   `shuffleArray(cards, random.int(2 ** 32))` with `shuffleArray` from `/engine`.
   Hanabi, Poker and Blackjack scale one draw per swap, so they use
   `Math.floor(random.next() * (i + 1))` instead of `random.shuffle`.
   Cuttle uses the setup context's `seed` for its original deal algorithm
   and keeps the remaining deck in the position.
3. **Reconnect one seat at a time.** Explicitly select fields in `view`.
   Generate `legalMoves` from that projection. Give each player a session,
   keep bot randomness independent, and map policy IDs separately from menu
   indices. Compare observations while changing just an opponent's hidden
   die, the cards they keep in an exchange, or a player's own hidden card.
4. **Verify the boundary.** Fork, snapshot and persist immediately before
   a random move. Submit it to each continuation and compare the resulting
   state and record. Verify the record, then corrupt a checkpoint and check
   that replay reports the right decision. See `test/testLiarsDice.ts`,
   `test/testCoup.ts`, `test/testHanabi.ts`, `test/testPoker.ts`,
   `test/testPrisonersDilemma.ts`, `test/testBlackjackIntegration.ts`
   and `test/testCuttle.ts`.
5. **Run the real consumers.** Exercise the browser and bridge and compile
   the example against an installed package. Once the fixtures agree, remove
   the old rules and keep those comparisons as regression tests. If you
   correct a bug, verify the corrected result separately. Poker checks
   shaped rewards against the bet a player faced before folding.

### When several seats can respond

List every eligible responder in `status.activePlayers`, in a deterministic
order. Keep the original turn owner and any pending action in the position.
For example, after a failed challenge in Coup, the challenger chooses a card
to lose. The definition then either resumes the claim or advances the turn.
The browser and RL environment never need to finish a partially applied move.

Choose a priority policy on the host. For a [Coup response window](../examples/coup.md#response-windows),
a single pass means *everyone declined*. Collect provisional answers before
submitting that pass. For training, [SessionAEC](../ai/rl-environments.md#host-a-defined-game)
and `simulateMatch` act for the first active seat that has a legal choice.

If eligibility depends on private cards, set `observations.privateTurns`
to `true`. Check each seat's `status`, `view`, menu and messages, including
those sent to spectators. Use `match.status()` only on the host. A waiting
seat may see an empty `activePlayers` even while others can act.

### When a server owns the match

Replace `new CuttleGame({ variant, seed })` with
`await cuttle.create({ variant }, { seed })`. Bind a player with
`match.forPlayer("player_1")`. Replace `getObservation()` and
`getValidActions()` with one `session.observe()` and submit a typed
`legalMoves` entry with `await session.play(move)`. Close the match at
the end of the game.

For [online play](../examples/cuttle.md#authoritative-rooms), keep membership
and rematch votes outside the position. Bind each connection to a new
adapter. A turn number alone can't distinguish two discards on the same
turn. Send the latest `menuId` with each `cuttle:action` or `cuttle:ready`
request and invalidate outstanding menus when a seat or match changes.
`cuttle:action` is a room command; the match commits the corresponding
typed decision through `game:play`. The [MCP client](../ai/mcp.md) now
submits both the displayed menu number and the zero-based index.

### When the host starts a new round

For Blackjack, replace `new BlackjackGame()` and `new MultiagentBlackjackGame()`
with `await blackjack.create({ players }, { seed })`. Each player supplies
`name`, `bankroll`, `bet` and optionally `sideBets`. Setup posts wagers and
deals. Check `match.status()` before requesting an action: a natural can
settle the round at setup. Use the player's menu for every decision, including
declining insurance. Replace reads of `doc.blackjack` with a seat's `view`
or the host's `match.state`. The old saves use a different position format.

For another round call `nextBlackjackRound(match.state, wagers)` before
closing the match. Only the host receives the remaining shoe. Training
resets instead start fresh. [SessionGym](../ai/rl-environments.md#host-one-policy)
handles every decision of a solo episode.

### When everyone must choose

Keep pending moves in the position. Remove each player from `activePlayers`
as they commit and project only their own pending choice. Once all choices
are in, settle them in one rule and clear the pending moves. Test that
substituting a different first move leaves the other seat's entire
observation unchanged. A record can stop after that first decision.

In Prisoner’s Dilemma, replace `createGame(engine, { rounds })` with
`await prisonersDilemma.create({ maxRounds, agentNames })` and
`new Tournament(engine, ...)` with `runTournament(strategies, { rounds, seed })`.
`PrisonersDilemmaParallel` now uses [SessionParallel](../ai/rl-environments.md#host-simultaneous-rounds).
Always supply both actions; a missing action no longer defaults to cooperation.
Await `env.close()` when done.

### When the team wins or scores together

List every seat in `winners` for a shared victory. Use an empty list for a
finish that is neither a win nor a loss, such as a partial Hanabi score.
The default RL reward then gives every seat `0`. Instead, compare two of
the seat's observations in [`reward({ before, after })`](../ai/rl-environments.md#control-one-seat),
for example the change in a public score. Don't store a per-move delta in
the position just for training: a seat that only observes on its own turn
would miss what happened in between. [SessionAEC](../ai/rl-environments.md#host-a-defined-game)
collects the reward from every seat after each accepted move.

### When setup can end the game

Check `status()` immediately after creation. In Poker a player can post
their last chip as a blind, so the host can settle a hand with an empty
decision log. `SessionAEC` reports the result at `reset()`. For a single
seat, pass `{ fromStart: true }` as the third argument to `createRLAdapter`
at creation. Omit it for a player joining a game in progress.

Replace `info(observation)` with `info({ after })`. Both `reward` and
`info` receive the same `RLTransition`. Its `before` is optional: use the
game's opening baseline for a first frame with `fromStart`, for example
`after.view.score - (before?.view.score ?? 0)`.

### Replace a training host's step hook

`SessionAEC` subclasses no longer implement `onStep`. Move intermediate
rewards to `policy.reward` and per-seat details to `policy.info`, so the
same options give a single seat and a full episode the same values.

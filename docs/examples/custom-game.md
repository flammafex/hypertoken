# Custom game recipe

Use `defineGame()` to describe a game once and create independent matches.
In this two-player game, players alternate taking one to three stones.
The player who takes the last stone wins.

## Define and play

Import from the installed package as shown below. In a checkout, run
`npm run build` and import from `./dist/core/index.js` in a root-level file.

```ts
import { defineGame, type GameDefinition } from "hypertoken-monorepo";

type Position = { stones: number; next: string; winner: string | null };
type Moves = { take: { count: number } };
type Options = { size: number };

const rules: GameDefinition<Position, Moves, Options> = {
  id: "stones",
  version: 1,
  setup({ size }) {
    if (!Number.isInteger(size) || size < 1) throw new Error("Invalid pile size");
    return { stones: size, next: "Ada", winner: null };
  },
  moves: {
    take: {
      validate: ({ state, player }, payload) =>
        player === state.next && state.winner === null &&
        Number.isInteger(payload?.count) && payload.count >= 1 &&
        payload.count <= Math.min(3, state.stones),
      apply({ state, player }, { count }) {
        const next = player === "Ada" ? "Bo" : "Ada";
        return { ...state, stones: state.stones - count, next };
      },
    },
  },
  rules: [{
    name: "declare-winner",
    resolve({ state, player }) {
      if (state.stones === 0 && state.winner === null) {
        return { ...state, winner: player };
      }
    },
  }],
};

const game = defineGame(rules);
const match = await game.create({ size: 5 });
await match.play("Ada", { type: "take", payload: { count: 2 } });
const result = await match.playChecked("Bo", { type: "take", payload: { count: 3 } });
if (result.status === "accepted") {
  console.log(result.appliedRules); // ["declare-winner"]
  console.log(match.state.winner);  // Bo
}
```

`Moves` maps names to payload types. For a move with no payload, declare
`pass: void`, supply its handler, and call `await match.play("Ada", { type: "pass" })`.
Omit `Options` and use `setup: () => ...` for games created with `await game.create()`.
JavaScript callers can use the same API without type annotations.

## How a move resolves

`create()` runs synchronous `setup` for a fresh Engine. Keep match data in the
returned plain JSON object. `validate`, `apply`, and `resolve` can be synchronous
or asynchronous. They receive frozen copies of the position and move data.

1. HyperToken checks for a nonempty player ID and a declared move. Games with
   [player observations](#player-observations) also check the player's current
   menu. Use `validate` for eligibility and payload checks, including input from
   untyped callers. Return `true` to continue or `false` to reject the move.
2. `apply` returns the **complete next position**. Omitted fields are removed.
   This position is private to the move while its rules run.
3. Each rule receives the latest staged `state`, the acting `player`, and the
   original `move`. Return `undefined` to skip a rule, or a complete position to
   fire it. Rules run in declaration order, starting over after each firing.
   Give each rule a unique name and a condition that eventually becomes false.
   A move that needs more than 64 firings fails.
4. When every rule skips, the Engine publishes the final position in one write.
   In this example, observers never see an empty pile without a winner.

Any of these callbacks can call `reject("Hand is full")` from its context to
refuse the move, even after earlier rules have fired. An unexpected exception
instead signals a failure. Both discard the staged position. Keep the callbacks
free of side effects: a separate Engine dispatch, a change to a shared variable,
or an external request can't be undone by discarding a position.

## Handle the result

Use `await match.play(player, move)` to resolve with `void` on success and
throw on rejection or failure. `await match.playChecked(player, move)` runs
the same move and returns a `MoveOutcome`:

| `status` | Meaning |
| --- | --- |
| `accepted` | The move committed. `appliedRules` lists the rule names in firing order, including repeats. |
| `rejected` | The move didn't write a position. `code` and `message` explain why. |
| `failed` | Execution failed. `message` describes the error. `stateMayHaveChanged` reports whether the Engine observed a document change during dispatch, including changes from other writers. |

`INVALID_PLAYER`, `UNKNOWN_MOVE`, and `ILLEGAL_MOVE` identify input or game
refusals. `BUSY` means another move is resolving on this match. `STALE_POSITION`
means another write replaced the document before the move could commit. Read
the current position and reconsider the decision before resubmitting.

## Managed randomness

Use the callback's `random` instead of `Math.random()` to make draws
repeatable. The host can supply a seed from `0` to `2**32 - 1` as the second
argument to `create`. If omitted, HyperToken generates one; the host can read
it as `match.seed`. For a game with no setup options, pass `undefined` first.

```ts
const dice = defineGame<{ rolls: number[] }, { roll: void }>({
  id: "dice",
  setup: (_, { random }) => ({ rolls: [random.int(6) + 1] }),
  moves: {
    roll: {
      apply: ({ state, random }) => ({ rolls: [...state.rolls, random.int(6) + 1] }),
    },
  },
});

const first = await dice.create(undefined, { seed: 42 });
const second = await dice.create(undefined, { seed: 42 });
await first.play("Ada", { type: "roll" });
await second.play("Ada", { type: "roll" });
// Both matches now have the same two rolls.
```

`random.next()` returns a number in `[0, 1)`, `random.int(maxExclusive)` draws
an integer below the given bound (from `1` to `2**32`), and
`random.shuffle(items)` returns a shuffled copy. Setup, move application, and
rules draw from the same stream in execution order. Validators and observation
callbacks cannot draw. Use `random` only while its callback is running, including
awaited work; don't save it for later.

A rule that returns `undefined` discards its tentative draws. An accepted move
commits the new cursor along with the position. Rejected, failed, and stale
moves do not advance it. Forks and saves preserve the cursor, so the next draw
does not restart the stream.

Keep the seed and saved document on the host. The generator is for repeatable
play and simulation, not cryptographic unpredictability.

## Record a match

Pass `{ record: true }` in the second argument to `create()` and give setup
only JSON inputs. After any move settles, `match.exportRecord()` returns a
host-only JSON record that `game.replay()` can play from setup. It records
accepted decisions and verifies they still produce the same positions and
observations. It doesn't record snapshots. See [Replay with seeds](../concepts/deterministic-replay.md)
for a complete example and recording limits.

## Player observations

Use `match.status()` to read the public turn or result without projecting a
private view. Use `match.observe(player)` to get one player's `view`, the public `status`,
and their `legalMoves` from the same committed position. The host picks the
player ID. Give the player the observation, keeping `match.state`, the Engine,
history and saves on the host.

In this sealed-bid game all three players can act initially. After Ada bids, Bo
can see that Ada has acted, but not which card she chose.

```ts
type Deal = { hands: Record<string, number[]>; bids: Record<string, number> };
type Bids = { bid: { slot: number } };
type BidView = { hand: number[]; bid: number | null };
const seats = ["Ada", "Bo", "Cy"];

const auction = defineGame<Deal, Bids, void, BidView>({
  id: "sealed-bids",
  setup: () => ({ hands: { Ada: [2, 7], Bo: [3, 6], Cy: [1, 9] }, bids: {} }),
  observations: {
    players: () => seats,
    status({ bids }) {
      const activePlayers = seats.filter(id => bids[id] === undefined);
      if (activePlayers.length) return { phase: "playing", activePlayers };
      const highest = Math.max(...Object.values(bids));
      const leaders = seats.filter(id => bids[id] === highest);
      return { phase: "finished", winners: leaders.length === 1 ? leaders : [] };
    },
    view: ({ state, player }) => ({
      hand: state.hands[player],
      bid: state.bids[player] ?? null,
    }),
    legalMoves: ({ view }) => view.hand.map((_, slot) => ({
      type: "bid" as const, payload: { slot },
    })),
  },
  moves: {
    bid: {
      apply({ state, player }, { slot }) {
        const card = state.hands[player][slot];
        return { ...state, bids: { ...state.bids, [player]: card } };
      },
    },
  },
});

const round = await auction.create();
await round.play("Ada", round.observe("Ada").legalMoves[1]);
const bo = round.observe("Bo");
console.log(bo.view);   // { hand: [3, 6], bid: null }
console.log(bo.status); // { phase: "playing", activePlayers: ["Bo", "Cy"] }
await round.play("Bo", bo.legalMoves[0]);
await round.play("Cy", round.observe("Cy").legalMoves[0]);
console.log(round.observe("Ada").status); // { phase: "finished", winners: ["Ada"] }
```

The four callbacks are synchronous and should have no side effects:

- `players(state)` lists all seats allowed to observe, including waiting and
  finished players. Use distinct, nonempty IDs. The roster stays on the host.
- `status(state)` identifies the active players or the winners. An empty
  `winners` list means a draw. Everyone sees this information.
- `view({ state, player })` selects the fields that seat may see. Build a plain
  JSON object explicitly: everything returned here is visible to the player.
- `legalMoves({ player, view, status })` lists complete commands in display
  order. It receives only projected data. Waiting and finished players get
  an empty list without calling this function.

`observe()` returns a frozen, detached `PlayerObservation<BidView, Bids>`.
It throws for unknown seats or missing observations. Reading a view doesn't
run move validators or effects. On submission the game rebuilds the menu and
checks the full command, including payload values, before running `validate`,
`apply`, and any required rules. A previously listed move may now be rejected.

## Player sessions

Give a UI or bot a `PlayerSession<BidView, Bids>` when it needs to both read
and play. The host chooses the seat once. Using the auction above:

```ts
const nextRound = await auction.create();
const ada = nextRound.forPlayer("Ada");
const boSeat = nextRound.forPlayer("Bo");

const choice = ada.observe().legalMoves[1];
const decision = await ada.play(choice);
if (decision.status === "accepted") {
  console.log(ada.observe().view.bid);    // 7
  console.log(boSeat.observe().view.bid); // null
}
```

`session.player` is fixed. `session.observe()` reads the latest committed
position for that seat. `await session.play(move)` uses the same checks and
rules as host play and returns a `PlayerMoveOutcome`:

| `status` | What the player receives |
| --- | --- |
| `accepted` | The move committed. Call `observe()` for the new view. |
| `rejected` | `code` is `ILLEGAL_MOVE`, `INVALID_PLAYER`, `BUSY`, or `STALE_POSITION`. Unknown and unlisted moves both give `ILLEGAL_MOVE`. |
| `failed` | Execution failed. The host keeps diagnostic details. |

`forPlayer()` requires a valid observation for the seat. If the game removes
that seat from `players(state)`, the existing session's `observe()` throws
`Player observation unavailable.` and its moves are rejected with
`INVALID_PLAYER`. If a projection callback throws, the session reports the
same generic observation error and play fails without exposing the exception.

A session belongs to one live match. Create new sessions on a fork, restore,
or resume. In a networked game, the host authenticates the connection, picks
its seat, and passes only the submitted move to that session.

## Player adapters

Here a human, a model and a numeric policy play the same auction. Keep one
adapter per seat for the life of the match. Each one receives a session;
only the host holds `shared`.

```ts
import { createHumanAdapter, createMcpAdapter, createRLAdapter } from "hypertoken-monorepo";

const shared = await auction.create();
const ui = createHumanAdapter(shared.forPlayer("Ada"), (move, { view }) =>
  `Bid ${view.hand[move.payload.slot]}`);
const tools = createMcpAdapter(shared.forPlayer("Bo"));
const policy = createRLAdapter(shared.forPlayer("Cy"), {
  observationSize: 2,
  actionCount: 2,
  encode: ({ view }) => view.hand,
  actionId: move => move.payload.slot,
});

// Show one button per choice. Here the player clicks "Bid 7".
const menu = ui.observe();
console.log(menu.choices.map(c => c.label)); // ["Bid 2", "Bid 7"]
await ui.play(menu.menuId, menu.choices[1].index);

// These are the two tool calls a model makes to select Bo's first card.
const seen = await tools.callTool("game_observe");
await tools.callTool("game_play", { menuId: seen.structuredContent.menuId, index: 0 });

// A simple policy scores each slot by the card value. Mask before choosing.
const frame = policy.observe();
const legal = frame.actionMask.flatMap((valid, i) => valid ? [i] : []);
if (legal.length) {
  const best = legal.reduce((a, b) => frame.observation[b] > frame.observation[a] ? b : a);
  await policy.play(frame.menuId, best);
}
console.log(ui.observe().status);      // { phase: "finished", winners: ["Cy"] }
console.log(policy.observe().reward);  // 1
```

The UI gets `player`, `view`, `status`, `menuId` and `choices`. Each choice
has a zero-based `index`, a `label` and its typed `move`. The default label
shows the move name and payload. The [MCP tools](../ai/mcp.md#serve-a-player-session)
use the same menu. A [policy](../ai/rl-environments.md#control-one-seat)
gets a numeric vector and a mask in its own action order.

Save the `menuId` with the choices you displayed or sent to a policy. If the
view, public status or legal commands change, `play(menuId, index)` rejects
the old choice with `STALE_POSITION`. Read again and choose from the new menu.
A private change invisible to the seat preserves its menu. A successful move
consumes it, even when the visible position stays the same. IDs are local to
one adapter; create fresh adapters for reconstructed matches.

## Simulate a match

`simulateMatch()` advances a match that defines player observations. Use the
auction above to try a strategy on a fork:

```ts
import { simulateMatch, type SimulationAgent } from "hypertoken-monorepo";

const liveAuction = await auction.create(undefined, { seed: 42, record: true });
const trial = liveAuction.fork();
const highest: SimulationAgent<BidView, Bids> = ({ view }) =>
  view.hand.indexOf(Math.max(...view.hand));

const result = await simulateMatch(trial, {
  maxDecisions: 3,
  agentSeed: 7,
  agents: {
    Ada: highest,
    Bo: ({ legalMoves }, random) => random.int(legalMoves.length),
    Cy: highest,
  },
});
if (result.status === "finished") {
  console.log(result.winners, result.decisionCount); // ["Cy"], 3
}
const verified = await auction.replay(trial.exportRecord());
console.log(liveAuction.status()); // All three seats can still bid.
```

Each agent receives the same frozen observation as its player session and a
separate random stream. Return the zero-based index of a legal move, directly
or in a promise. The host takes the first seat in `activePlayers` with a
nonempty menu, awaits its choice, and submits that command through
`playChecked()`. After each accepted move it waits for any attached Rule
Engine to settle before reading the next turn. For games with several
eligible players, the order in `activePlayers` sets priority.

`agentSeed` is an unsigned 32-bit integer (default `0`). Each invocation starts
fresh streams by seat ID. Extra draws by one agent don't affect other agents or
game randomness. Use the stream only during that agent's callback. To reproduce
choices, use the same starting position, agent seed, and deterministic agents
with fresh local state. To replay decisions from an external model, enable
[recording](../concepts/deterministic-replay.md) when creating the match.

`decisionCount` counts accepted moves in this call, including moves that leave
the position unchanged. `maxDecisions` is a required nonnegative safe integer.
It bounds the number of decisions; asynchronous callbacks must still settle.

| `result.status` | Meaning |
| --- | --- |
| `finished` | `winners` lists the winning seats, or is empty for a draw. Finishing on the last allowed move counts as finished. |
| `limit` | The game is still playing and the budget ran out. `activePlayers` identifies the current turn. |
| `stalled` | No active seat has a legal move. `activePlayers` can be empty. |
| `rejected` | A checked move was refused or the position changed while an agent was choosing. Inspect `player`, `move`, `code`, and `message`. |
| `failed` | `stage` identifies an `observation`, `agent`, or `move` error. A missing agent or invalid index is an agent error. |

The host gets the result on the first stop, without automatic retries. Keep
diagnostics on the host. Only accepted decisions enter a recorded match.
Starting with invalid options, a busy match, or another simulation already
running on the match rejects the call. Use a separate fork for each trial.

To [debug the replay](../concepts/deterministic-replay.md#step-through-a-record),
inspect Cy's menu just before the final bid and try the lower card:

```ts
const debug = await auction.debugReplay(trial.exportRecord());
try {
  await debug.seek(2);
  const cy = debug.observe("Cy");
  console.log(cy.view.hand); // [1, 9]
  const alternative = debug.fork();
  await alternative.play(cy.player, cy.legalMoves[0]);
  await debug.stepForward();
  console.log(debug.status());       // { phase: "finished", winners: ["Cy"] }
  console.log(alternative.status()); // { phase: "finished", winners: ["Ada"] }
} finally {
  await debug.close();
}
```

## Simulate a batch

Use `simulateBatch()` with the compiled game and the same setup inputs you
would pass to `create()`. This experiment gives Ada the highest-card strategy
from above and lets Bo and Cy choose at random:

```ts
import { simulateBatch, type SimulationBatchOptions } from "hypertoken-monorepo";

const experiment: SimulationBatchOptions<BidView, Bids> = {
  seed: 42,
  count: 1_000,
  maxDecisions: 3,
  createAgents: () => ({
    Ada: highest,
    Bo: ({ legalMoves }, random) => random.int(legalMoves.length),
    Cy: ({ legalMoves }, random) => random.int(legalMoves.length),
  }),
};
const batch = await simulateBatch(auction, undefined, experiment);
console.log(batch.summary.wins, batch.summary.draws);
console.log(batch.summary.statusCounts, batch.summary.meanDecisions);

// Rerun one case with recording enabled, without executing cases 0–416.
const [entry] = (await simulateBatch(auction, undefined, {
  ...experiment, startIndex: 417, count: 1, record: true,
})).cases;
if (entry.record) {
  const replayed = await auction.replay(entry.record);
  console.log(replayed.status());
}
```

The batch seed and each absolute, zero-based index determine a game `seed`
and an `agentSeed`. Running a range separately gives the same cases as taking
that slice of a larger run. Keep the seed and range fixed to compare strategies
on the same initial deals. `count` must be positive; the seed, count, first
index and last index must fit in unsigned 32-bit integers.

Each case creates a fresh match from a private copy of the supplied JSON
inputs. The host calls `createAgents(index)` once after setup. Create any
stateful strategies inside this factory so they start fresh for every case.
Matches run one at a time and are closed before starting the next one.

`batch.cases` is in index order. Each entry contains its `index`, both seeds,
and its single-match `result`. Setup and install errors (`stage: "setup"`)
leave no match to record. Agent factory or startup errors (`stage: "start"`)
can leave an empty record. Both count as failed cases with zero decisions.
The host closes any Engine it created before starting the next case. Invalid
batch settings or non-JSON setup inputs reject the whole call before setup.

`summary.statusCounts` counts each stop reason separately. `draws` counts
finished matches with no winners. `wins` gives each winning seat one win per
victory, including shared victories. `totalDecisions` and `meanDecisions`
include accepted moves across all cases, including unfinished ones.

Keep the report on the host. Recording is off by default. Set `record: true`
to keep all available [replay records](../concepts/deterministic-replay.md)
or `record: "unfinished"` to record during every match but retain only
non-finished prefixes. The latter saves report space without rerunning agents.
An invalidated journal produces `recordError` alongside the original result.
Replay restores the accepted prefix; a refused or failed move is in the
result, outside the record. Rerunning an agent requires deterministic agent
code to reproduce its choice.

## Continue a match

A fork, a snapshot restore, and a storage resume each return a separate
playable match at the captured position without rerunning `setup`.

```ts
import { MemoryAdapter } from "hypertoken-monorepo/core/storage/MemoryAdapter.js";

const live = await game.create({ size: 5 });
await live.play("Ada", { type: "take", payload: { count: 2 } });

const trial = live.fork();
await trial.play("Bo", { type: "take", payload: { count: 3 } });
console.log(trial.state.winner, live.state.stones); // Bo, 3

const saved = JSON.stringify(live.snapshot());
const restored = game.restore(JSON.parse(saved));
console.log(restored.state.next); // Bo

const storage = new MemoryAdapter();
await live.persist(storage, "round-1");
const resumed = await defineGame(rules).resume(storage, "round-1");
if (resumed) await resumed.play("Bo", { type: "take", payload: { count: 1 } });
```

| Operation | Local action history |
| --- | --- |
| `match.fork()` | Starts empty. The branch shares document ancestry with its parent. |
| `game.restore(match.snapshot())` | Restores the snapshot's serialized Engine history without replaying it. |
| `await game.resume(storage, name)` | Starts empty. Returns `null` if the save is missing. |

If recording was enabled, each of these operations preserves the replay
record up to the captured position, independently of local Engine history.

The document stores the game's `id`, `version`, and managed random state. Use a
stable ID and increase the version (a positive integer, default `1`) when old
positions become incompatible. Loading a mismatched save or a save without a
valid random state throws before installing game code. Keep any setup options
needed for later play in the position.

Moves and required rules come from the definition. If your game also uses
Engine policies, listeners, or a [Rule Engine](../architecture/rule-engine.md),
register fresh instances in the definition's synchronous `install(engine)`
hook. It runs once per Engine after the position is available. Keep setup
writes in `setup`; the hook also runs on existing positions. Runtime objects,
including policy counters, aren't saved. Keep facts that must survive a restart
in the document.

Await the current move before capturing a match. If you attach a Rule Engine
with `engine.useRuleEngine()`, also `await match.engine.ruleEngine?.whenIdle()`.
`fork()`, `snapshot()`, and `persist()` refuse to capture an in-flight dispatch
or a pending rule. For storage across restarts, use a [persistent adapter](../persistence/save-load.md).

## How this uses the Engine

`match.state` returns a detached copy of the full position. For hidden
information, derive a separate view for each player. In an authoritative
room, the server determines the player ID from the connection.

`match.engine` is the host's Engine. Setup dispatches `game:setState` to
initialize `doc.game`. Host and session play dispatch the match-local `game:play`
action with `{ player, move }`. A local commit handler updates `doc.game` and
the random cursor in one transaction without rewriting unchanged fields.
Return the complete next position; omitted fields are deleted. A successful
move records one decision in history and emits one `engine:action`, even if
the position didn't change. A rejected move adds no history entry. The separate
[Rule Engine](../architecture/rule-engine.md) observes committed actions and may
issue further actions asynchronously. Put required consequences in `rules` so
all play methods wait for them.

This whole-position model suits local or server-ordered play. Merging
concurrent writes does not check that the combined position is legal. For
lower-level operations on `Stack`, `Source`, and `Space`, or field-level
updates to shared documents, see [custom actions](../action-reference/custom-actions.md)
and [game actions](../action-reference/game-actions.md).

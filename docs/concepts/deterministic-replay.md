# Recording and verified replay

## Record and replay a match

Use a **seed** to reproduce random draws, a [save](../persistence/save-load.md)
to continue from a position, and a **record** to verify how you got there.
Save the following file next to [stones.ts](../examples/custom-game.md#define-and-play)
and run it with the [TypeScript instructions](../examples/custom-game.md#run-the-typescript-examples).

```ts
// replay.ts
import { game } from "./stones.js";

const match = await game.create({ size: 5 }, { seed: 42, record: true });
await match.play("Ada", { type: "take", payload: { count: 2 } });
await match.play("Bo", { type: "take", payload: { count: 3 } });

const json = JSON.stringify(match.exportRecord());
await match.close();
const replayed = await game.replay(JSON.parse(json));
console.log(replayed.state.winner); // Bo
await replayed.close();
```

The record is host-only. It may contain secret setup options, the seed, and
moves other players never saw. Don't send it through a player session or
adapter. The exported record is detached and read-only; save or transmit it
as JSON where appropriate.

The `hypertoken.game-record` v2 format contains the game ID and definition
version, the `mulberry32-v1` seed, optional setup inputs, and the ordered
accepted decisions. It also stores a checkpoint after setup and after each
accepted decision. The earlier v1 format has no checkpoints and is not
accepted by verified replay.

Setup options must be plain JSON data. For a game with no setup options, pass
`undefined` and the record will omit `options`. Failed and rejected moves
aren't recorded; accepted moves that leave the position unchanged are.
The record has no Engine history or document bytes. Checkpoints contain
fingerprints, not copies of positions or private views.

Both [backends](../api/game-api.md#choose-a-backend) produce the same
record format. For a memory episode, export before closing. Replaying the
record builds a document-backed match from the accepted prefix, even if
the simulation stopped before the end of the game.

## What replay verifies

Replay checks the record format and game identity before running setup, then
submits each decision through normal move validation and rule resolution. A
rejected or failed decision stops replay and identifies its zero-based index.
Even if every move succeeds, HyperToken compares the position, random cursor,
player observations and legal menus (when defined), and the names of rules
that fired. A `GameReplayDivergenceError` identifies the first mismatch with
`component` and `decisionIndex` (`null` for setup).

Recording evaluates observations for every authorized seat when it makes a
checkpoint. Keep those callbacks free of side effects and valid at every
settled position. Observation callbacks receive state with object keys in
a stable order. Use arrays when game order is meaningful.

Fingerprints compare canonical JSON values: object key order doesn't matter,
but array order does. They don't depend on Automerge actor IDs, document bytes,
or timestamps. They detect divergence, not tampering or authorship. A
successful replay returns a live match that can record more decisions.

## Step through a record

Open `game.debugReplay(record)` on the host to inspect a decision or try an
alternative. With the stones record above, what if Bo had taken just one?

```ts
// replay.ts (continued)
const debug = await game.debugReplay(JSON.parse(json));
try {
  await debug.stepForward();                // Ada took two.
  console.log(debug.index, debug.state.stones); // 1, 3
  console.log(debug.nextDecision?.player);  // Bo
  const alternative = debug.fork();
  await alternative.play("Bo", { type: "take", payload: { count: 1 } });
  await alternative.play("Ada", { type: "take", payload: { count: 2 } });

  await debug.seek(debug.length);           // Finish the original line.
  console.log(debug.previousDecision?.appliedRules); // ["declare-winner"]
  console.log(debug.state.winner, alternative.state.winner); // Bo, Ada
  await alternative.close();
  await debug.stepBack();                   // Back to Bo's choice.
} finally {
  await debug.close();
}
```

`index` counts accepted decisions, including no-ops. Boundary `0` is setup;
`length` is the end of the record, even if the game is still in progress.
`seek(n)` accepts integers from `0` through `length`. Navigation returns
`true` when the cursor moves and `false` when already at the requested
boundary or stepping past an endpoint. Await each operation before reading
the position, navigating again, forking, or closing.

`state` is a frozen copy of the full host position. In games with
[player observations](../examples/custom-game.md#player-observations),
`status()` gives the full host schedule or outcome. `observe(player)` gives
the seat's view, status and legal menu at this boundary, including any
`privateTurns` filtering. `checkpoint` is the verified evidence for the
position. `previousDecision` and `nextDecision` are `null` at the respective
ends. The next decision describes what the record **expects** to happen.

Opening checks the entire record's structure and verifies setup. Moving
forward verifies only the new decisions, using the same checks as `replay()`.
If decision `i` fails or diverges, the debugger stops at boundary `i`, just
before that decision. You can inspect `nextDecision` and fork the verified
prefix. Moving backward or recovering from a committed mismatch replays the
prefix from setup, so setup, install hooks and game callbacks may run again.
If recovery itself fails, the debugger closes and raises an `AggregateError`
with the original error as its cause.

`fork()` returns an independent match with the verified decision prefix and
random cursor. Continue playing and export its record as usual. Closing the
debugger releases its internal match; forks remain playable.

## Boundaries

Export after `await match.whenIdle()`. Installing a Rule Engine or running
read-only observers preserves the record. A document change outside `game:play`
invalidates it. Examples include an `install` hook, observer, or policy that
writes to the document, a `once` rule's fired marker, undo, and incoming sync
changes. A recorded match needs a valid journal to fork, take a snapshot,
compact, or save through the match API.

Forks, snapshot restores, and storage resumes retain the record up to the
captured point. Each continuation appends to its own copy; playing a fork
doesn't change the parent's record. Compaction keeps the record when it
preserves the same document contents. Export JSON separately to replay
from setup, not just continue from the saved position.

Determinism depends on the definition. Don't read wall time, use ambient
randomness, or depend on mutable external state or network results in game
callbacks. If such a value matters to the game, supply it as an explicit input.
Replay uses the recorded decisions rather than asking agents to decide again.

For a [simulation batch](../examples/custom-game.md#simulate-a-batch), use
`startIndex` and `count: 1` to run one case again with its original agents.
To inspect a recorded failure without calling them, replay `entry.record`
and inspect `entry.result` for the reason it stopped.

## Lower-level Engine actions

For lower-level Engine actions, keep the starting state and record any
explicit shuffle seeds and other inputs. A seed reproduces a shuffle only
if its input order is the same. The Engine's local action log does not
capture remote writes, and CRDT synchronization does not replay player decisions.

**Continuation is not replay.** Forks, saves, and
[`compact()`](../persistence/compaction.md) preserve the current position
and managed random cursor. `persist()` and `resume()` do not save the
Engine's local action log. Local undo restores an available checkpoint, not
the exact state before each move, and is disabled while networking or sync
is attached.

# Replay with seeds

## Record and replay a match

Opt in when creating a match from [`defineGame()`](../examples/custom-game.md).
For example, using the stones definition from that recipe:

```ts
const match = await game.create({ size: 5 }, { seed: 42, record: true });
await match.play("Ada", { type: "take", payload: { count: 2 } });
await match.play("Bo", { type: "take", payload: { count: 3 } });

const json = JSON.stringify(match.exportRecord());
const replayed = await game.replay(JSON.parse(json));
console.log(replayed.state.winner); // Bo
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

## Boundaries

Export after the move or compaction has finished. A document change outside
`game:play` invalidates a recording rather than omitting that change from the log.
This includes an `install` hook that writes to the document, host writes,
undo, and incoming sync changes. A recorded match must have a valid journal
to fork, take a snapshot, or save through the match API.

Forks, snapshot restores, and storage resumes retain the record up to the
captured point. Each continuation appends to its own copy; playing a fork
doesn't change the parent's record. Compaction keeps the record when it
preserves the same document contents. Export JSON separately to replay
from setup, not just continue from the saved position.

Determinism depends on the definition. Don't read wall time, use ambient
randomness, or depend on mutable external state or network results in game
callbacks. If such a value matters to the game, supply it as an explicit input.
Replay uses the recorded decisions rather than asking agents to decide again.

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

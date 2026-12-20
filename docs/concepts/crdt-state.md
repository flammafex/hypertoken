# Game state (Automerge)

## One document per game

The default backend uses `Chronicle`, which wraps an Automerge document.
In a [defined match](../examples/custom-game.md#how-this-uses-the-engine),
HyperToken stores the position, managed random stream and optional decision
record together. Return the next position from the move or rule. A separate
document write can [invalidate recording](deterministic-replay.md#boundaries).

For a disposable simulation or training run, the [memory backend](../api/game-api.md#choose-a-backend)
can run the same game without creating a document. Replay its record to
create a verified document match.

With the lower-level Engine API, a deck or pile (`Stack`), board and its zones
(`Space`), and combined draw pool (`Source`) use the same document. Write
custom game state through `game:setState`.

Automerge tracks which changes depend on which earlier changes. It is a conflict-free replicated data type (CRDT): peers can apply each other's changes and converge on the same document. A sync update carries document changes, not commands to run a second time. The game document emits `state:changed` and the Engine emits `state:updated`.

## Mutation boundary

Application code should call the asynchronous `engine.dispatch(type, payload)` API. The TypeScript `ActionRegistry` handler opens the Chronicle transaction. This single path preserves action history, checkpointing, events, observer notifications, and dispatch error reporting. Direct caller-side `session.change()` bypasses those lifecycle guarantees.

## What convergence does not provide

**CRDT merge guarantees convergence, not legality.** For example, two peers or forks can each draw the same top card and place it in a different hand. Merging those changes can leave the card in both hands even though each draw was locally legal. Use an [authoritative server](../networking/authoritative-server.md) to validate moves in one order and send per-player views when the game has hidden information. Use peer sync only when the game can handle the results of concurrent changes.

## Related features

- [Save and resume](../persistence/index.md) the game document; the action log is separate.
- [Verified replay](deterministic-replay.md) to check the outcome of every decision.
- [Branching](forkable-worlds.md) for what-if analysis or AI lookahead.
- [Offline-first sync](offline-first-sync.md) and [conflict modeling](conflict-modeling.md) for games that allow concurrent edits.

# Game Loop

This is part of the advanced Engine API (`hypertoken-monorepo/engine`). Games written with `defineGame()` don't need it; see [what is stable](../api/contracts.md#choose-a-surface).

For a [defined game](../api/game-api.md), `match.status()` is the host's
canonical schedule and outcome. A player session receives its own projected
status. [`simulateMatch()`](../examples/custom-game.md#simulate-a-match) reads
that host schedule and seat observations, then submits decisions through
`match.playChecked()`. It does not use the replicated `GameLoop`.

## Optional registry loop

An Engine starts without loop state unless its document already has it. Opt
in only when an advanced registry workflow needs replicated turn counters:

```ts
const loop = await engine.enableGameLoop(100);
```

This dispatches `game:loopInit` only if `doc.gameLoop` is missing and returns
the Engine's `GameLoop` facade. It does not start the loop or reset saved turns.
Recorded matches reject `enableGameLoop()` to protect their journals.
The facade observes `state:updated`, diffs `doc.gameLoop` against its cached
state, and emits `loop:start`, `loop:stop`, or `turn:changed` on the loop.
Its controls dispatch the corresponding [loop actions](../action-reference/game-actions.md#game-loop).
The host still decides when to advance turns and how to enforce turn ownership
and limits. Don't bypass the recording guard by dispatching loop writes
directly on a recorded match: those writes invalidate its journal.

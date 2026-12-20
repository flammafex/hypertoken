# Actions

For a [defined game](../examples/custom-game.md#how-a-move-resolves), submit
a move such as `{ type: "take", payload: { count: 2 } }` through the player
session or `match.playChecked(player, move)`. The match dispatches its own
`game:play` action. The move name belongs to the game, so `take` doesn't
need a global handler.

## Engine actions

This is part of the advanced Engine API (`hypertoken-monorepo/engine`). Games written with `defineGame()` don't need it; see [what is stable](../api/contracts.md#choose-a-surface). Actions are commands named with `category:verb`, for example `stack:draw`, `space:place`, `agent:create`, and `game:setState`. `engine.dispatch()` constructs the action, runs the TypeScript `ActionRegistry` handler, records the successful action, emits lifecycle events, and [notifies observers](../api/engine-api.md#observe-committed-actions).

Dispatch is asynchronous:

```javascript
await engine.dispatch("stack:shuffle", { seed: 12345 });
const [card] = await engine.dispatch("stack:draw", { count: 1 });
await engine.dispatch("game:setState", {
  key: "scoreboard",
  patches: [{ path: ["score", "red"], value: 1 }],
});
```

On a defined match, `game:setState` rejects writes to the [match-owned keys](../action-reference/game-actions.md#game-state-and-lifecycle) `game`, `gameDefinition` and `gameRecord`. Only `game:play` or the match's own `game:setPosition` replaces the position and random cursor in `doc.game`.

Handlers mutate the Chronicle through their execution context. Caller code must not bypass dispatch with a direct document transaction. An unknown action or handler failure is reported as a dispatch error; post-commit observer failures do not turn a committed state change into a different mutation path.

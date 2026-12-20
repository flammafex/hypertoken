# Custom actions

For a game's player moves, start with [`defineGame()`](../examples/custom-game.md).
For lower-level commands, pass `localActions` to the Engine constructor.
The Engine copies the table and looks there first for both `dispatch()` and
`context.mutate()`. Other Engines still use their own handlers.

```js
import { Engine } from "hypertoken-monorepo/engine";

const engine = new Engine({
  localActions: {
    "custom:score": (engine, { points }, context) => {
      if (!Number.isInteger(points) || points < 1) throw new Error("Invalid points");
      const score = engine.session.state.score ?? 0;
      return context.mutate("game:setState", { key: "score", value: score + points });
    },
  },
});

const outcome = await engine.dispatchChecked("custom:score", { points: 2 });
if (!outcome.ok) console.error(outcome.error.message);
```

`context.mutate()` invokes another handler under the outer action's history,
events, and [post-commit notifications](../api/engine-api.md#observe-committed-actions).
Use it only while that handler is running. Submit player decisions through
`match.playChecked()` on the host or `session.play()` for one seat; `game:play`
cannot be a nested mutation. Validate before writing: multiple mutations are
not a transaction. Forks inherit local handlers, so use the `engine` argument
to access the current branch. Handler functions aren't saved in the document.

Keep validation and required writes in the handler or the game definition.
An action observer runs only after the action has succeeded and cannot undo
that result.

For process-wide registration, `registerAction(type, handler)` and
`unregisterAction(type)` are available from `hypertoken-monorepo/engine`.
Registering an existing global type overwrites it with a warning.

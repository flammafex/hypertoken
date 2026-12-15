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

await engine.dispatch("custom:score", { points: 2 });
```

`context.mutate()` invokes another handler under the outer action's history,
events, and policy evaluation. Use it only while that handler is running.
Submit player decisions through `match.play()` or `match.playChecked()`;
`game:play` cannot be a nested mutation. Validate before writing: multiple mutations
are not a transaction. Forks inherit local handlers, so use the `engine`
argument to access the current branch. Handler functions aren't saved in
the document.

For process-wide registration, `registerAction(type, handler)` and
`unregisterAction(type)` are available from `hypertoken-monorepo/engine`.
Registering an existing global type overwrites it with a warning.

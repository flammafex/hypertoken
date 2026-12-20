# Game actions

Game actions manage shared game state and optional loop state. They are
still ActionRegistry entries; “network” and “persistence” operations are Engine
APIs, not action types.

## Game state and lifecycle

| Type | Payload | Result / effect |
|---|---|---|
| `game:start` | none | Marks the game started and returns game state |
| `game:end` | `{ winner?, reason? }` | Marks the game ended |
| `game:pause` | none | Marks the game paused |
| `game:resume` | none | Resumes and updates pause duration |
| `game:nextPhase` | `{ phase }` | Sets phase and increments turn |
| `game:setProperty` | `{ key, value }` | Sets one `gameState` property |
| `game:mergeState` | `{ state }` | Assigns fields into `gameState` |
| `game:setState` | `{ key, value?, replace?, reconcile?, patches? }` | Writes game-specific top-level state |
| `game:getState` | none | Returns materialized game state |

`game:setState` accepts either `value` or `patches`, never both. A patch is
`{ path: string[], value }`; missing intermediate objects are created. Values
are sanitized with JSON serialization, so `undefined`, functions, class
instances, and other non-JSON values are not a supported state format.

With `reconcile: true`, provide the complete next JSON object as `value`.
Unchanged data is left in place, and keys omitted from the new object are
deleted. Don't combine `reconcile: true` with `replace: true` or `patches`.

[Defined games](../examples/custom-game.md#how-this-uses-the-engine) store
their position and random cursor as one immutable value in `doc.game`. Don't
write that key with `game:setState`; use the match's `game:setPosition`
action instead.

```js
await engine.dispatch("game:setState", {
  key: "scoreboard",
  value: { phase: "recruit", score: { red: 0, blue: 0 } },
});

await engine.dispatch("game:setState", {
  key: "scoreboard",
  patches: [{ path: ["score", "red"], value: 1 }],
});
```

## Game loop

Use these seven registry types only for an advanced workflow that needs its
own replicated turn state. The Engine does not initialize `doc.gameLoop`
automatically. Attach the facade with `const loop = await engine.enableGameLoop(100)`;
it preserves existing loop state and rejects recorded matches. Defined games
use `match.status()` instead.

`game:loopInit`, `game:loopStart`, `game:loopStop`, `game:nextTurn`,
`game:setPhase`, `game:setMaxTurns`, `game:setActiveAgent`.

Payloads are respectively `{ maxTurns? }`, none, `{ phase? }`,
`{ agentCount? }`, `{ phase }`, `{ maxTurns }`, and `{ index }`.

## Auxiliary actions

`rule:initRules` initializes `doc.rules.fired`; `rule:markFired` accepts
`{ name, timestamp? }` and returns whether this dispatch claimed a previously
unfired rule. Attaching a [Rule Engine](../architecture/rule-engine.md) does
not need `rule:initRules`. A successful `once` claim writes to the document
and invalidates a defined game's journal. `debug:log` accepts any payload,
returns it, and logs only when `engine.debug` is enabled. These are registry
entries, not Engine network or storage operations.

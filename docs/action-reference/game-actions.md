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
| `game:setProperty` | `{ key, value }` | Sets one `gameState` property. Throws without `key`. |
| `game:mergeState` | `{ state }` | Assigns the fields of `state` into `gameState` (shallow). |
| `game:setState` | `{ key, value?, replace?, reconcile?, patches? }` | Writes game-specific top-level state |
| `game:getState` | none | Returns materialized game state |

The lifecycle actions also emit events of the same name, except that
`game:nextPhase` emits `game:phaseChanged`. Start, end, pause and resume emit
`game:started`, `game:ended`, `game:paused` and `game:resumed`. These are event
names, not actions.

`game:setState` accepts either `value` or `patches`, never both. A patch is
`{ path: string[], value }`; missing intermediate objects are created. Values
are sanitized with JSON serialization, so `undefined`, functions, class
instances, and other non-JSON values are not a supported state format.

With `reconcile: true`, provide the complete next JSON object as `value`.
Unchanged data is left in place, and keys omitted from the new object are
deleted. Don't combine `reconcile: true` with `replace: true` or `patches`.

In a [defined game](../examples/custom-game.md#how-this-uses-the-engine),
`game:setState` rejects writes to `game` (position and random cursor),
`gameDefinition` (identity and seed) and `gameRecord` (optional replay history)
before changing the document. Play moves with `game:play`. To replace the
position outside play, the host can use the match-local `game:setPosition`
action, which invalidates an active recording.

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

| Type | Payload | Result / effect |
|---|---|---|
| `game:loopInit` | `{ maxTurns? }` | Replaces `doc.gameLoop` with a fresh loop in phase `setup`. `maxTurns` defaults to 100, and a non-finite value also uses 100. Unlike `enableGameLoop()`, which keeps existing state, this resets it. |
| `game:loopStart` | none | Sets `running`, resets `turn` to 0, and sets phase `play` and active agent index 0. No-op without a loop. |
| `game:loopStop` | `{ phase? }` | Clears `running` and sets the phase (default `stopped`). No-op without a loop. |
| `game:nextTurn` | `{ agentCount? }` | Increments `turn` and advances the active agent index modulo `agentCount`; the index is 0 when `agentCount` is omitted. No-op without a loop. |
| `game:setPhase` | `{ phase }` | Sets the phase. No-op without a loop. |
| `game:setMaxTurns` | `{ maxTurns }` | Sets the turn limit. No-op without a loop. |
| `game:setActiveAgent` | `{ index }` | Sets the active agent index. No-op without a loop. |

## Auxiliary actions

`rule:initRules` replaces `doc.rules` with an empty `fired` map, which clears
earlier fired claims. `rule:markFired` accepts `{ name, timestamp? }` and
returns whether this dispatch claimed a previously unfired rule. Attaching a
[Rule Engine](../architecture/rule-engine.md) does not need `rule:initRules`.
A successful `once` claim writes to the document
and invalidates a defined game's journal. `debug:log` accepts any payload,
returns it, and logs only when `engine.debug` is enabled. These are registry
entries, not Engine network or storage operations.

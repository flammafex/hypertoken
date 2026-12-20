# Extending HyperToken

Start with [`defineGame()`](examples/custom-game.md) for player moves and
the rules that must resolve with them. The lower-level Engine extensions in
this guide are for document-backed hosts and advanced registry workflows.

## Overview

| Extension Point | Purpose | When to Use |
|-----------------|---------|-------------|
| [Custom Actions](#custom-actions) | Add new game operations | New mechanics not in built-in actions |
| [Rules](#rules) | Queue optional follow-up work | Work that can run after commit |
| [Action observers](#action-observers) | Notify a local consumer after commit | Logging, metrics, or UI notifications |
| [Agents](#agents) | Choose from one seat's legal moves | Live bots or automated matches |

---

## Custom Actions

Use `localActions` to register `namespace:operation` handlers on one Engine.
Validate before writing and use the handler's `context.mutate()` to call
registry writes under the same dispatch lifecycle. Multiple writes do not
form a transaction. For shared registration, use
[`registerAction()`](action-reference/custom-actions.md).

```js
import { Engine } from "hypertoken-monorepo/engine";

const engine = new Engine({
  localActions: {
    "score:add": (engine, { points }, context) => {
      if (!Number.isSafeInteger(points) || points < 1) {
        throw new Error("Expected positive integer points");
      }
      const score = engine.session.state.score ?? 0;
      return context.mutate("game:setState", { key: "score", value: score + points });
    },
  },
});

const outcome = await engine.dispatchChecked("score:add", { points: 2 });
if (!outcome.ok) console.error(outcome.error.message);
```

---

## Rules

Use the [Rule Engine](architecture/rule-engine.md) for optional follow-up
work. Construct one `new RuleEngine(engine)` to attach a queue. It evaluates
conditions after commit, higher-priority rules first. Filter on the triggering
action so unrelated actions and the rule's own dispatches don't retrigger it.

```js
import { RuleEngine } from "hypertoken-monorepo/engine";

const rules = new RuleEngine(engine);
rules.addRule(
  "score-milestone",
  (engine, action) => action?.type === "score:add" && engine.session.state.score >= 10,
  () => console.log("Reached ten points"),
  { priority: 10, once: true },
);

await engine.dispatch("score:add", { points: 8 });
await engine.whenIdle();
```

Call `engine.whenIdle()` from the host to wait for dispatch and the rule
queue, including cascades. A `once` claim is itself a document write and
invalidates a match journal even when the sequence only reads. Keep effects
that must succeed with a move in the definition's `rules`, not in this queue.

## Action observers

```js
const stop = engine.observeAction(action => {
  if (action.type === "score:add") {
    console.log("Score:", engine.session.state.score);
  }
}, { priority: 10 });

await engine.dispatch("score:add", { points: 1 });
stop();
```

These callbacks run synchronously after a successful dispatch has been
recorded and receive frozen `{ id, type, timestamp }` metadata, not its
payload or result. Higher priority runs first; ties run in registration order.
Active callbacks are guarded against synchronous re-entry. Registration
rejects `async` functions. Exceptions and unexpected returned promises are
reported on `engine:error`, and notification promises are not awaited.
Use the [Rule Engine](architecture/rule-engine.md) for asynchronous work.
Observers are for local notifications, not validation or mandatory effects.
See the [Engine API](api/engine-api.md#observe-committed-actions).

---

## Agents

Give a live bot only `match.forPlayer(id)`. Have it read
`session.observe().legalMoves` and submit one move with `await session.play(move)`.
The host can use `match.playChecked(id, move)` for diagnostics. Use
[`SimulationAgent`](api/agent-api.md#simulation-agents) for automated matches:
it selects a menu index, and `simulateMatch()` handles scheduling and checked
submission. The existing [`agent:*` actions](action-reference/agent-actions.md)
store records, resources and tokens in `doc.agents`; they don't run bots.

---

## Optional registry loop

Defined games use `match.status()` for the schedule and outcome. Only for a
registry workflow with its own replicated turn state, opt in with
`const loop = await engine.enableGameLoop(100)`. Construction does not create
`doc.gameLoop`; enabling the facade initializes missing state and preserves
existing turns. Recorded matches reject this call to protect the journal.
Any `Stack`, `Space`, or `Source` supplied to an Engine must share its exact
Chronicle session.

---

## Next Steps

- [Architecture Guide](architecture/index.md) - How components connect
- [Migration guide](api/migration.md#replace-legacy-agents-and-policies) - Replace former extension APIs
- [Testing Guide](./TESTING.md) - Test your extensions
- [Actions Reference](../engine/ACTIONS.md) - Built-in actions

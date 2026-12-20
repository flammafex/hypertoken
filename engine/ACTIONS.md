# HyperToken Action Reference

The [action reference](../docs/action-reference/index.md) lists all 81
built-in Engine actions. For player decisions, use the [game API](../docs/api/game-api.md).

---

## Quick Reference

Import `Engine` and the registry utilities from `hypertoken-monorepo/engine`.
Await each dispatch, including handlers that return no value. The examples
below assume an Engine with the relevant containers attached.

### By Category

| Category | Count | Documentation |
|----------|-------|---------------|
| **Stack** | 11 | [Stack Actions](../docs/action-reference/stack-actions.md) |
| **Space** | 14 | [Space Actions](../docs/action-reference/space-actions.md) |
| **Source** | 7 | [Source Actions](./actions/SOURCE.md) |
| **Agent** | 17 | [Agent Actions](../docs/action-reference/agent-actions.md) |
| **Game** | 9 | [Game Actions](./actions/GAME.md) |
| **GameLoop** | 7 | Game loop lifecycle (loopInit, loopStart, loopStop, nextTurn, setPhase, setMaxTurns, setActiveAgent) |
| **Rules** | 2 | Rule engine state (markFired, initRules) |
| **Token** | 5 | [Token Actions](./actions/TOKEN.md) |
| **Debug** | 1 | Debug helpers (debug:log) |
| **Batch** | 8 | [Batch Actions](./actions/BATCH.md) — `tokens:*`, TS ActionRegistry |
| **Total (TS ActionRegistry)** | **81** | **100% Complete** |

> Category counts reflect the TS `ActionRegistry` via `listActions()` (81 actions). The 8 `tokens:*` Batch actions are included; they route through the TS ActionRegistry like every other action.

---

## Action Categories

### 🎴 [Stack Actions](../docs/action-reference/stack-actions.md) (11)
Operations on the primary card stack.

**Actions:** shuffle, draw, reset, burn, peek, cut, insertAt, removeAt, swap, reverse, discard

**Use cases:** Shuffling at game start, drawing cards, stack manipulation, dealer procedures

---

### 🎯 [Space Actions](../docs/action-reference/space-actions.md) (14)
Operations on the game space and zones.

**Actions:** place, clear, move, flip, remove, createZone, deleteZone, clearZone, shuffleZone, transferZone, fanZone, stackZone, spreadZone, lockZone

**Use cases:** Playing cards to zones, moving pieces on board, arranging layouts, zone management

---

### 👟 [Source Actions](./actions/SOURCE.md) (7)
Operations on multi-stack containers.

**Actions:** draw, shuffle, burn, reset, addStack, removeStack, inspect

**Use cases:** Casino games with multiple stacks, blackjack, baccarat, weighted randomness

---

### 👥 [Agent Actions](../docs/action-reference/agent-actions.md) (17)
Replicated records and interactions in `doc.agents`. These actions do not
register decision makers. For humans and bots, use
[player sessions and simulation agents](../docs/api/agent-api.md).

**Actions:** create, remove, setActive, giveResource, takeResource, addToken, removeToken, drawCards, discardCards, get, getAll, transferResource, transferToken, stealResource, stealToken, trade, setMeta

**Use cases:** Game setup, resource management, trading economies, theft mechanics, agent state

---

### 🎮 [Game Actions](./actions/GAME.md) (9)
High-level game state management and lifecycle.

**Actions:** start, end, pause, resume, nextPhase, setProperty, mergeState, setState, getState

**Use cases:** Game flow control, phase transitions, win conditions, custom state tracking

**`game:setState`** — generic game-state writer. Lets game code write game-specific top-level state keys (`doc.myGame`, `doc.cuttle`) and nested field-level writes through `engine.dispatch()` instead of raw `session.change()`.

- **Payload:** `key` (top-level doc key to write, required) plus either `value` (whole-key write) or `patches` (batch of nested field writes). With `value`, use `replace: true` to overwrite, `reconcile: true` to apply a complete JSON object without rewriting unchanged data, or neither to merge with `Object.assign` when the current value is an object.
- **Patches shape:** `patches: [{ path: string[], value: any }]` — for each entry writes `doc[key].path[0]….path[n] = value`, creating missing objects along the way.
- **Semantics:** All writes happen in a single `session.change("game:setState", ...)`. Reconciliation deletes omitted keys and leaves equal subtrees untouched. Field-level mode ensures `doc[key]` exists, then walks each patch path using `if (!cur[seg]) cur[seg] = {}`.
- **JSON sanitization:** Every value (whole-key `value` and each `patch.value`) is passed through `JSON.parse(JSON.stringify(v))` centrally, stripping `undefined` members that Automerge rejects. Non-serializable values throw `"value must be JSON-serializable"`.
- **Validation:** `reconcile: true` requires an object value and cannot be used with `replace: true` or `patches`. Each patch needs a value and a non-empty path of strings.
- **TS-only:** `game:setState` routes through the TS `ActionRegistry` (consistent with `game:setProperty`, `game:mergeState`).

```javascript
// Whole-key write
await engine.dispatch("game:setState", { key: "myGame", value: { pieces: {}, turn: 1 } });

// Replace an existing key outright
await engine.dispatch("game:setState", { key: "cuttle", value: { phase: "recruit" }, replace: true });

// Batch nested field-level writes
await engine.dispatch("game:setState", {
  key: "myGame",
  patches: [
    { path: ["pieces", "p1", "owner"], value: "Alice" },
    { path: ["turn"], value: 2 },
  ],
});
```

---

### 🔄 [Token Actions](./actions/TOKEN.md) (5)
Token transformation and relationship management.

**Actions:** transform, attach, detach, merge, split

**Use cases:** Equipment systems, status effects, crafting, combining/dividing resources

---

### 📊 [Batch Actions](./actions/BATCH.md) (8)
Collection operations and queries. The `tokens:*` actions are implemented in the TS `ActionRegistry` like every other action.

**Actions:** filter, map, forEach, collect, count, find, shuffle, draw

**Use cases:** Finding cards, batch modifications, counting resources, state queries, parallel operations

---

### 🔄 GameLoop Actions (7)
Optional replicated turn state for advanced registry workflows. Construction
does not initialize `doc.gameLoop`. `enableGameLoop()` rejects recorded
matches. Use `match.status()` for defined-game turns, not `GameLoop`.

**Actions:** loopInit, loopStart, loopStop, nextTurn, setPhase, setMaxTurns, setActiveAgent

**Use cases:** Starting/stopping game loops, advancing turns, phase transitions, setting the active agent

```javascript
const loop = await engine.enableGameLoop(100); // Attach; initialize only if missing.
loop.on("turn:changed", (event) => console.log(event.payload.turn));
await engine.dispatch("game:loopStart");
await engine.dispatch("game:nextTurn");
await engine.dispatch("game:setPhase", { phase: "betting" });
await engine.dispatch("game:setActiveAgent", { index: 0 });
await engine.dispatch("game:loopStop", { phase: "complete" });
```

---

### 📏 Rules Actions (2)
Rule Engine state tracking. Constructing `new RuleEngine(engine)` attaches
its queue without initializing rule state. A successful `once` claim creates
`doc.rules.fired` if needed and invalidates a recorded match's journal.

**Actions:** markFired, initRules

**Use cases:** Recording which rules have fired, initializing rule state in the CRDT

```javascript
await engine.dispatch("rule:initRules");
await engine.dispatch("rule:markFired", { name: "low-health-warning", timestamp: Date.now() });
```

---

### 🐞 Debug Actions (1)
Debug logging for Engine actions.

**Actions:** log

**Use cases:** Logging payloads when `engine.debug` is enabled.

```javascript
await engine.dispatch("debug:log", { message: "turn started" });
```

---

## Usage Patterns

### Common Workflows

**Starting a Card Game**
```javascript
// 1. Setup
await engine.dispatch("game:start");
await engine.dispatch("agent:create", { name: "Alice" });
await engine.dispatch("agent:create", { name: "Bob" });

// 2. Shuffle and deal
await engine.dispatch("stack:shuffle", { seed: 42 });
await engine.dispatch("agent:drawCards", { name: "Alice", count: 5 });
await engine.dispatch("agent:drawCards", { name: "Bob", count: 5 });
```

**Agent Trading**
```javascript
await engine.dispatch("agent:giveResource", { name: "Alice", resource: "gold", amount: 250 });
await engine.dispatch("agent:giveResource", { name: "Bob", resource: "wood", amount: 200 });

// Direct resource transfer
await engine.dispatch("agent:transferResource", {
  from: "Alice",
  to: "Bob",
  resource: "gold",
  amount: 50
});

// Atomic trade
await engine.dispatch("agent:trade", {
  agent1: "Alice",
  agent2: "Bob",
  offer1: { resource: "gold", amount: 100 },
  offer2: { resource: "wood", amount: 200 }
});
```

**Token Relationships**
```javascript
// Each action returns a new token value.
const equipped = await engine.dispatch("token:attach", {
  host: { id: "runner" },
  attachment: { id: "boots" },
  attachmentType: "footwear"
});

const faster = await engine.dispatch("token:transform", {
  token: equipped,
  properties: { meta: { speed: 15 } }
});
```

**Batch Operations**
```javascript
const tokens = [
  { id: "a", group: "gold", rev: true },
  { id: "b", group: "silver", rev: false },
];

const reversed = await engine.dispatch("tokens:filter", { tokens, predicate: "reversed" });
const goldCount = await engine.dispatch("tokens:count", { tokens, predicate: "group:gold" });
```

---

## Event System

Every successful dispatch emits `engine:action` on the Engine. For ordered
post-commit notifications, use `observeAction()` and keep its unsubscribe
function:

```javascript
const unsubscribe = engine.observeAction((action) => {
  if (action.type === "agent:transferResource") {
    console.log(`Resource transfer committed: ${action.id}`);
  }
}, { priority: 10 });
```

[Action observers](../docs/api/engine-api.md#observe-committed-actions) run
synchronously, highest priority first and in registration order for ties.
They receive frozen `{ id, type, timestamp }` metadata, without a payload or
result. Re-entry is guarded, and thrown errors or unexpected returned promises
go to `engine:error`. Registration rejects `async` functions. Use the
[Rule Engine](../docs/architecture/rule-engine.md) for asynchronous work.
Call `unsubscribe()` to remove the callback. Keep mandatory effects in the
move or handler, not its post-commit notifications.

**Common events:**
- `engine:action` — every successful dispatch (payload = the `Action`)
- `engine:error` — dispatch failures and post-commit notification errors
- `state:updated` — session state changed (after each mutation)
- `game:started`, `game:ended`, `game:paused`, `game:resumed`, `game:phaseChanged`
- `turn:changed`, `loop:start`, `loop:stop` — emitted by the optional `GameLoop` facade
- `rule:triggered`, `rule:error`, `rule:cleared`
- `engine:undo`, `engine:restored`, `engine:compacted`, `engine:merged`, `engine:saved`

---

## Error Handling

Await `dispatch()` inside `try` to catch a refusal, or use `dispatchChecked()`
to inspect a structured outcome. For example, after the trade above Alice
has 100 gold:

```javascript
try {
  await engine.dispatch("agent:transferResource", {
    from: "Alice",
    to: "Bob",
    resource: "gold",
    amount: 1000
  });
} catch (error) {
  console.error(error.message);
}
```

---

## Custom Actions

For typed player moves, use [`defineGame()`](../docs/examples/custom-game.md).
Its match-local `game:play` action resolves the move and its required rules
before replacing `doc.game` once. The position and random cursor are one
immutable value; a host replaces it with the match-local `game:setPosition`.
`match.playChecked()` distinguishes accepted moves, rejections and execution
failures. To add [local actions](../docs/action-reference/custom-actions.md)
directly, pass a handler table to the Engine:

```javascript
import { Engine } from 'hypertoken-monorepo/engine';

const engine = new Engine({
  localActions: {
    "custom:announce": (engine, payload) => engine.eventBus.emit("custom:announce", payload),
  },
});
await engine.dispatch("custom:announce", { text: "ready" });
```

Local handlers take precedence over the shared registry in both `dispatch()`
and `context.mutate()`. Import `registerAction()` from `hypertoken-monorepo/engine`
to register a handler process-wide.

---

## Testing

Run the test suite:

```bash
# Run all tests
npm test
```

---

## Quick Action Lookup

### By Use Case

**Card Games**
- Deal: `agent:drawCards`
- Shuffle: `stack:shuffle`
- Play: `space:place`
- Discard: `agent:discardCards`

**Resource Management**
- Give: `agent:giveResource`
- Take: `agent:takeResource`
- Transfer: `agent:transferResource` (resources) / `agent:transferToken` (tokens)
- Trade: `agent:trade`

**Token Lifecycle**
- Create: Use Token constructor
- Modify: `token:transform`
- Combine: `token:merge`
- Split: `token:split`
- Destroy: Remove from collections

**Queries**
- Find one: `tokens:find`
- Find many: `tokens:filter`
- Count: `tokens:count`
- Collect all: `tokens:collect`

**Game Flow**
- Start: `game:start`
- Phases: `game:nextPhase`
- End: `game:end`
- Pause: `game:pause`, `game:resume`

---

## Navigation

- [All action categories](#by-category)
- [Engine API](../docs/api/engine-api.md)
- [Custom actions](../docs/action-reference/custom-actions.md)
- [Main README](../README.md)
- [Examples](../examples/)
- [Patterns](../patterns/)

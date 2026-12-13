# Custom game recipe

Use `defineGame()` to describe a game once and create independent matches.
In this two-player game, players alternate taking one to three stones.
The player who takes the last stone wins.

## Define and play

Import from the installed package as shown below. In a checkout, run
`npm run build` and import from `./dist/core/index.js` in a root-level file.

```ts
import { defineGame, type GameDefinition } from "hypertoken-monorepo";

type Position = { stones: number; next: string; winner: string | null };
type Moves = { take: { count: number } };
type Options = { size: number };

const rules: GameDefinition<Position, Moves, Options> = {
  id: "stones",
  version: 1,
  setup({ size }) {
    if (!Number.isInteger(size) || size < 1) throw new Error("Invalid pile size");
    return { stones: size, next: "Ada", winner: null };
  },
  moves: {
    take: {
      validate: ({ state, player }, payload) =>
        player === state.next && state.winner === null &&
        Number.isInteger(payload?.count) && payload.count >= 1 &&
        payload.count <= Math.min(3, state.stones),
      apply({ state, player }, { count }) {
        const next = player === "Ada" ? "Bo" : "Ada";
        return { ...state, stones: state.stones - count, next };
      },
    },
  },
  rules: [{
    name: "declare-winner",
    resolve({ state, player }) {
      if (state.stones === 0 && state.winner === null) {
        return { ...state, winner: player };
      }
    },
  }],
};

const game = defineGame(rules);
const match = await game.create({ size: 5 });
await match.play("Ada", { type: "take", payload: { count: 2 } });
const result = await match.playChecked("Bo", { type: "take", payload: { count: 3 } });
if (result.status === "accepted") {
  console.log(result.appliedRules); // ["declare-winner"]
  console.log(match.state.winner);  // Bo
}
```

`Moves` maps names to payload types. For a move with no payload, declare
`pass: void`, supply its handler, and call `await match.play("Ada", { type: "pass" })`.
Omit `Options` and use `setup: () => ...` for games created with `await game.create()`.
JavaScript callers can use the same API without type annotations.

## How a move resolves

`create()` runs synchronous `setup` for a fresh Engine. Keep match data in the
returned plain JSON object. `validate`, `apply`, and `resolve` can be synchronous
or asynchronous. They receive frozen copies of the position and move data.

1. HyperToken checks for a nonempty player ID and a declared move. Use `validate`
   to check player eligibility and payload values, including input from untyped
   callers. Return `true` to continue or `false` to reject the move.
2. `apply` returns the **complete next position**. Omitted fields are removed.
   This position is private to the move while its rules run.
3. Each rule receives the latest staged `state`, the acting `player`, and the
   original `move`. Return `undefined` to skip a rule, or a complete position to
   fire it. Rules run in declaration order, starting over after each firing.
   Give each rule a unique name and a condition that eventually becomes false.
   A move that needs more than 64 firings fails.
4. When every rule skips, the Engine publishes the final position in one write.
   In this example, observers never see an empty pile without a winner.

Any of these callbacks can call `reject("Hand is full")` from its context to
refuse the move, even after earlier rules have fired. An unexpected exception
instead signals a failure. Both discard the staged position. Keep the callbacks
free of side effects: a separate Engine dispatch, a change to a shared variable,
or an external request can't be undone by discarding a position.

## Handle the result

Use `await match.play(player, move)` to resolve with `void` on success and
throw on rejection or failure. `await match.playChecked(player, move)` runs
the same move and returns a `MoveOutcome`:

| `status` | Meaning |
| --- | --- |
| `accepted` | The move committed. `appliedRules` lists the rule names in firing order, including repeats. |
| `rejected` | The move didn't write a position. `code` and `message` explain why. |
| `failed` | Execution failed. `message` describes the error. `stateMayHaveChanged` reports whether the Engine observed a document change during dispatch, including changes from other writers. |

`INVALID_PLAYER`, `UNKNOWN_MOVE`, and `ILLEGAL_MOVE` identify input or game
refusals. `BUSY` means another move is resolving on this match. `STALE_POSITION`
means another write replaced the document before the move could commit. Read
the current position and reconsider the decision before resubmitting.

## Continue a match

Only `game.create()` runs `setup`. A fork, a snapshot restore, and a storage
resume each return a separate playable match at the captured position.

```ts
import { MemoryAdapter } from "hypertoken-monorepo/core/storage/MemoryAdapter.js";

const live = await game.create({ size: 5 });
await live.play("Ada", { type: "take", payload: { count: 2 } });

const trial = live.fork();
await trial.play("Bo", { type: "take", payload: { count: 3 } });
console.log(trial.state.winner, live.state.stones); // Bo, 3

const saved = JSON.stringify(live.snapshot());
const restored = game.restore(JSON.parse(saved));
console.log(restored.state.next); // Bo

const storage = new MemoryAdapter();
await live.persist(storage, "round-1");
const resumed = await defineGame(rules).resume(storage, "round-1");
if (resumed) await resumed.play("Bo", { type: "take", payload: { count: 1 } });
```

| Operation | Local action history |
| --- | --- |
| `match.fork()` | Starts empty. The branch shares document ancestry with its parent. |
| `game.restore(match.snapshot())` | Restores the snapshot's serialized Engine history without replaying it. |
| `await game.resume(storage, name)` | Starts empty. Returns `null` if the save is missing. |

The document stores the game's `id` and `version`. Use a stable ID and increase
the version (a positive integer, default `1`) when old positions become
incompatible. Loading a mismatched save throws before installing game code.
Keep any setup options needed for later play in the position.

Moves and required rules come from the definition. If your game also uses
Engine policies, listeners, or a [Rule Engine](../architecture/rule-engine.md),
register fresh instances in the definition's synchronous `install(engine)`
hook. It runs once per Engine after the position is available. Keep setup
writes in `setup`; the hook also runs on existing positions. Runtime objects,
including policy counters, aren't saved. Keep facts that must survive a restart
in the document.

Await the current move before capturing a match. If you attach a Rule Engine
with `engine.useRuleEngine()`, also `await match.engine.ruleEngine?.whenIdle()`.
`fork()`, `snapshot()`, and `persist()` refuse to capture an in-flight dispatch
or a pending rule. For storage across restarts, use a [persistent adapter](../persistence/save-load.md).

## How this uses the Engine

`match.state` returns a detached copy of the full position. For hidden
information, derive a separate view for each player. In an authoritative
room, the server determines the player ID from the connection.

`match.engine` is the host's Engine. Setup dispatches `game:setState` to
initialize `doc.game`. Both play methods dispatch the match-local `game:play`
action with `{ player, move }`. Its handler uses `context.mutate("game:setState", …)`
to replace `doc.game`, so a successful move records one decision in history and
emits one `engine:action`. A rejected move adds no history entry. The separate
[Rule Engine](../architecture/rule-engine.md) observes committed actions and may
issue further actions asynchronously. Put required consequences in `rules` so
both play methods wait for them.

This whole-position model suits local or server-ordered play. For lower-level
operations on `Stack`, `Source`, and `Space`, or field-level updates to shared
documents, see [custom actions](../action-reference/custom-actions.md) and
[game actions](../action-reference/game-actions.md).

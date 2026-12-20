/*
 * Copyright 2025 The Carpocratian Church of Commonality and Equality, Inc.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *      http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { deepStrictEqual } from "node:assert/strict";
import { getHeads, inspectChange, stats } from "@automerge/automerge";
import { defineGame } from "../core/index.js";
import { Chronicle, Engine } from "../engine/index.js";
import type { GameDefinition, GameMove, GameSnapshot, MoveOutcome } from "../core/index.js";
import { MemoryAdapter } from "../core/storage/MemoryAdapter.js";
import { RuleEngine } from "../engine/RuleEngine.js";
import { listActions } from "../engine/actions.js";

let passed = 0;
let failed = 0;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function expectError(run: () => unknown, expected: RegExp): Promise<void> {
  try {
    await run();
  } catch (err) {
    if (err instanceof Error && expected.test(err.message)) return;
    throw err;
  }
  throw new Error(`Expected an error matching ${expected}`);
}

async function test(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
    passed++;
    console.log(`✓ ${name}`);
  } catch (err) {
    failed++;
    console.error(`✗ ${name}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

interface Position {
  player: string;
  pile: { remaining: number };
  bonus?: number;
}

type Moves = { take: { count: number }; pass: void };

const rules: GameDefinition<Position, Moves, { size: number }> = {
  id: "take-away",
  setup: ({ size }) => ({ player: "Alice", pile: { remaining: size }, bonus: 1 }),
  moves: {
    take: {
      validate: ({ state, player }, payload) =>
        state.player === player && Number.isInteger(payload?.count) &&
        payload.count > 0 && payload.count <= state.pile.remaining,
      apply: ({ state, player }, { count }) => ({
        player, pile: { remaining: state.pile.remaining - count },
      }),
    },
    pass: {
      validate: ({ state, player }) => state.player === player,
      apply: ({ state }) => ({ ...state, player: state.player === "Alice" ? "Bob" : "Alice" }),
    },
  },
};

await test("games with overlapping move names and repeated matches stay independent", async () => {
  const registry = listActions();
  const takeAway = defineGame(rules);
  const first = await takeAway.create({ size: 6 });
  const other = defineGame({
    id: "take-points",
    setup: () => ({ score: 0 }),
    moves: {
      take: { apply: ({ state }, points: number) => ({ score: state.score + points }) },
    },
  });
  const second = await other.create();
  const third = await takeAway.create({ size: 9 });
  await Promise.all([
    first.play("Alice", { type: "take", payload: { count: 2 } }),
    second.play("Bob", { type: "take", payload: 5 }),
    third.play("Alice", { type: "pass" }),
  ]);
  assert(first.state.pile.remaining === 4 && first.state.player === "Alice", "first match lost its handler");
  assert(second.state.score === 5, "other game must interpret take as scoring");
  assert(third.state.pile.remaining === 9 && third.state.player === "Bob", "setup and play must be per match");
  assert(listActions().join() === registry.join(), "game definitions must not register global actions");
  const plain = await new Engine().dispatchChecked("game:play", { player: "Alice", move: { type: "pass" } });
  assert(!plain.ok && plain.error.code === "UNKNOWN_ACTION", "plain Engine must not expose game moves");
});

await test("one move records the submitted decision and runs one dispatch lifecycle", async () => {
  const match = await defineGame(rules).create({ size: 5 });
  const before = match.engine.history.length;
  const events: string[] = [];
  match.engine.on("engine:action", event => events.push(event.payload.payload.type));
  const move = { type: "take", payload: { count: 3 } } satisfies GameMove<Moves>;
  await match.play("Alice", move);
  move.payload.count = 100;
  const action = match.engine.history[before];
  assert(match.engine.history.length === before + 1, "internal write leaked into history");
  assert(events.join() === "game:play", "expected exactly one public game action");
  assert(action.payload.player === "Alice" && (action.payload.move as typeof move).payload.count === 3,
    "the decision should not alias the caller's payload");
  const snapshot = match.state;
  assert(snapshot.pile.remaining === 2 && !("bonus" in snapshot), "moves replace the complete position");
  snapshot.pile.remaining = 100;
  assert(match.state.pile.remaining === 2, "state reads should be detached from the Chronicle");
});

await test("a settled move reconciles nested maps and lists to the exact position", async () => {
  const initial = {
    retired: true,
    table: {
      reserve: 1,
      phase: "waiting",
      marker: { seat: 2 },
      deck: [1, 2, 3, 4],
      hands: [{ score: 1, stale: true, cards: [8] }, [3, 5]],
    },
  };
  const next = {
    ready: true,
    table: {
      pot: 2,
      phase: { round: 1 },
      marker: [2],
      deck: [3, 1, 2],
      hands: [{ score: 2, paid: false, cards: [8, 9] }, [5, 3], { score: 0, cards: [] }],
    },
  };
  const match = await defineGame<typeof initial | typeof next, { advance: void }>({
    id: "nested-position",
    setup: () => initial,
    moves: { advance: { apply: () => next } },
  }).create();
  await match.play("Alice", { type: "advance" });
  deepStrictEqual(match.state, next);
});

await test("each changed position writes one Automerge op and an accepted no-op writes none", async () => {
  const deck = Array.from({ length: 52 }, (_, card) => ({ rank: card % 13 + 1, suit: Math.floor(card / 13) }));
  const initial = { table: { turn: 0, deck } };
  const match = await defineGame<typeof initial, { advance: void; wait: void; draw: void }>({
    id: "fixed-deck",
    setup: () => initial,
    moves: {
      advance: { apply: ({ state }) => ({ table: { ...state.table, turn: state.table.turn + 1 } }) },
      wait: { apply: ({ state }) => ({ ...state }) },
      draw: { apply: ({ state }) => ({ table: { ...state.table, deck: state.table.deck.slice(1) } }) },
    },
  }).create();
  for (let turn = 1; turn <= 5; turn++) {
    const before = stats(match.engine.session.state);
    await match.play("Alice", { type: "advance" });
    const added = stats(match.engine.session.state).numOps - before.numOps;
    assert(added === 1, `turn ${turn}: expected one Automerge op, got ${added}`);
  }
  const before = stats(match.engine.session.state);
  const history = match.engine.history.length;
  const result = await match.playChecked("Alice", { type: "wait" });
  assert(result.status === "accepted", "the unchanged position should still be an accepted move");
  const after = stats(match.engine.session.state);
  assert(after.numOps === before.numOps && after.numChanges === before.numChanges,
    "an unchanged position should not add Automerge ops or changes");
  assert(match.engine.history.length === history + 1 && match.engine.history[history].type === "game:play",
    "an accepted no-op should record exactly one action");
  deepStrictEqual(match.state, { table: { turn: 5, deck } });
  await match.play("Alice", { type: "draw" });
  const doc = match.engine.session.state;
  assert(stats(doc).numChanges === after.numChanges + 1, "a front draw should commit one change");
  // The position and cursor are one immutable value, however much of the game changed.
  const [head] = getHeads(doc);
  const ops = inspectChange(doc, head)?.ops ?? [];
  deepStrictEqual(ops.map(op => [op.action, op.key, typeof op.value]), [["set", "game", "string"]],
    "a front draw should replace the stored position in a single operation");
  deepStrictEqual(match.state, { table: { turn: 5, deck: deck.slice(1) } });
});

await test("reconciliation rejects replace, patches and non-object values before writing", async () => {
  const engine = new Engine();
  await engine.dispatch("game:setState", { key: "position", value: { turn: 1 } });
  const before = engine.session.saveToBase64();
  const history = engine.history.length;
  for (const [args, expected] of [
    [{ value: { turn: 2 }, replace: true }, /replace or patches/],
    [{ patches: [{ path: ["turn"], value: 2 }] }, /replace or patches/],
    [{ value: 2 }, /JSON object/],
  ] as const) {
    const result = await engine.dispatchChecked("game:setState", { key: "position", reconcile: true, ...args });
    assert(!result.ok && expected.test(result.error.message) && !result.error.stateMayHaveChanged,
      `expected reconcile to reject ${JSON.stringify(args)}`);
    assert(engine.session.saveToBase64() === before && engine.history.length === history,
      "a rejected reconcile request must not change the document or enter history");
  }
});

await test("a destination veto rolls back a reconciled write", async () => {
  const next = { turn: 2 };
  class VetoingChronicle extends Chronicle {
    veto = false;

    override change(message: string, write: Parameters<Chronicle["change"]>[1], source?: string): void {
      super.change(message, doc => {
        write(doc);
        if (this.veto) {
          deepStrictEqual(JSON.parse(JSON.stringify(doc.position)), next);
          throw new Error("Destination vetoed the write");
        }
      }, source);
    }
  }
  const session = new VetoingChronicle();
  const engine = new Engine({ session });
  await engine.dispatch("game:setState", { key: "position", value: { turn: 1, retired: true } });
  const before = session.saveToBase64();
  const history = engine.history.length;
  let published = 0;
  engine.on("state:updated", () => published++);
  session.veto = true;
  const result = await engine.dispatchChecked("game:setState", { key: "position", value: next, reconcile: true });
  assert(!result.ok, "expected the destination to veto the write");
  assert(result.error.message === "Destination vetoed the write" && !result.error.stateMayHaveChanged,
    `expected the veto after staging the reconciled fields, got: ${result.error.message}`);
  assert(session.saveToBase64() === before && engine.history.length === history && published === 0,
    "the vetoed transaction must not change the document, enter history or notify state observers");
});

await test("invalid players, payloads and undeclared moves cannot change the position", async () => {
  const match = await defineGame(rules).create({ size: 2 });
  const before = match.engine.session.saveToBase64();
  const length = match.engine.history.length;
  let rejected = false;
  try {
    await match.play("Bob", { type: "pass" });
  } catch (err) {
    rejected = err instanceof Error && err.message.includes("Illegal move");
  }
  assert(rejected, "play must reject when the game refuses a move");
  for (const [player, move] of [
    ["", { type: "pass" }],
    ["Alice", { type: "take", payload: { count: 3 } }],
    ["Alice", { type: "take" }],
    ["Alice", { type: "game:setState", payload: { key: "game", value: {} } }],
    ["Alice", { type: "constructor" }],
  ] as const) {
    const result = await match.engine.dispatchChecked("game:play", { player, move });
    assert(!result.ok && !result.error.stateMayHaveChanged, `unexpected success or mutation: ${move.type}`);
  }
  assert(match.engine.session.saveToBase64() === before, "invalid moves changed the document");
  assert(match.engine.history.length === length, "invalid moves entered history");
});

await test("setup data and move tables are isolated from caller mutations", async () => {
  const start = { pile: { remaining: 3 } };
  const take = { apply: () => ({ pile: { remaining: 2 } }) };
  const game = defineGame({ id: "pile", setup: () => start, moves: { take } });
  const match = await game.create();
  start.pile.remaining = 20;
  take.apply = () => ({ pile: { remaining: 19 } });
  const initial = match.state;
  assert(initial.pile.remaining === 3, "setup data must be detached");
  assert((match.engine.history[0].payload.value as typeof start).pile.remaining === 3, "setup history was changed");
  await match.play("Alice", { type: "take" });
  assert(match.state.pile.remaining === 2, "late edits to the definition must not replace handlers");
});

function gate() {
  let open!: () => void;
  const wait = new Promise<void>(resolve => { open = resolve; });
  return { wait, open };
}

await test("automatic rules settle in priority order before publishing one position", async () => {
  const entered = gate();
  const resume = gate();
  const game = defineGame<Position, Moves, { size: number }>({
    ...rules,
    rules: [
      {
        name: "advance",
        resolve({ state, player, move }) {
          if (move.type === "take" && player === state.player && state.bonus === move.payload.count) {
            return { ...state, player: "Bob" };
          }
        },
      },
      {
        name: "score",
        async resolve({ state, move }) {
          if (move.type !== "take" || state.bonus !== undefined) return;
          entered.open();
          await resume.wait;
          return { ...state, bonus: move.payload.count };
        },
      },
    ],
  });
  const match = await game.create({ size: 5 });
  const other = await game.create({ size: 8 });
  const before = match.engine.session.saveToBase64();
  const changes = stats(match.engine.session.state).numChanges;
  const history = match.engine.history.length;
  const seen: Position[] = [];
  match.engine.on("state:updated", () => seen.push(match.state));
  const move = { type: "take", payload: { count: 2 } } satisfies GameMove<Moves>;
  const pending = match.playChecked("Alice", move);
  await entered.wait;
  move.payload.count = 4;
  assert(match.engine.session.saveToBase64() === before, "staged move leaked into the document");
  assert(match.engine.history.length === history && !seen.length, "observers saw a partial move");
  await expectError(() => match.snapshot(), /in flight/);
  await expectError(() => match.fork(), /in flight/);
  const second = await match.playChecked("Alice", { type: "pass" });
  assert(second.status === "rejected" && second.code === "BUSY", "overlapping move must be rejected");
  const direct = await match.engine.dispatchChecked("game:play", { player: "Alice", move: { type: "pass" } });
  assert(!direct.ok && !direct.error.stateMayHaveChanged, "direct dispatch must respect the pending move");
  await other.play("Alice", { type: "pass" });
  assert(other.state.player === "Bob", "one pending move blocked another match");
  resume.open();
  const result: MoveOutcome = await pending;
  assert(result.status === "accepted" && result.appliedRules.join() === "score,advance",
    "a later rule must be able to enable an earlier rule");
  assert(match.engine.history.length === history + 1 && match.engine.history[history].type === "game:play",
    "one decision must record one game:play action");
  assert(match.engine.history[history].result === result, "the action must record the settled result");
  assert(stats(match.engine.session.state).numChanges === changes + 1,
    "the settled move and its consequences must commit in one Chronicle transaction");
  assert(seen.length === 1 && seen[0].pile.remaining === 3 && seen[0].bonus === 2 && seen[0].player === "Bob",
    "only the settled position should be visible, using the originally submitted payload");
});

await test("a rule can reject a staged draw without consuming the card", async () => {
  const match = await defineGame({
    id: "locked-hand",
    setup: () => ({ deck: [4, 7], hand: [3], limit: 1 }),
    moves: {
      draw: {
        validate: async ({ state }) => state.deck.length > 0,
        apply: ({ state }) => ({
          ...state, deck: state.deck.slice(1), hand: [...state.hand, state.deck[0]],
        }),
      },
    },
    rules: [{
      name: "hand-limit",
      resolve({ state, reject }) {
        if (state.hand.length > state.limit) reject("Hand is full.");
        return undefined;
      },
    }],
  }).create();
  const before = match.engine.session.saveToBase64();
  const history = match.engine.history.length;
  const result = await match.playChecked("Alice", { type: "draw" });
  assert(result.status === "rejected" && result.code === "ILLEGAL_MOVE" && result.message === "Hand is full.",
    "expected the rule's reason rather than an execution failure");
  assert(match.engine.session.saveToBase64() === before && match.engine.history.length === history,
    "a late rejection must leave the deck, hand and history untouched");
});

await test("a late failure discards the move and every staged consequence", async () => {
  const match = await defineGame<Position, Moves, { size: number }>({
    ...rules,
    rules: [
      {
        name: "refill",
        resolve: ({ state }) => state.pile.remaining === 0 ? { ...state, pile: { remaining: 10 } } : undefined,
      },
      {
        name: "score",
        async resolve({ state }) {
          if (state.pile.remaining === 10) throw new Error("scoring failed");
          return undefined;
        },
      },
    ],
  }).create({ size: 2 });
  const before = match.engine.session.saveToBase64();
  const history = match.engine.history.length;
  const published: string[] = [];
  match.engine.on("state:updated", () => published.push("state"));
  match.engine.on("engine:action", () => published.push("action"));
  match.engine.observeAction(() => { published.push("observer"); });
  const move: GameMove<Moves> = { type: "take", payload: { count: 2 } };
  const illegal = await match.playChecked("Bob", move);
  assert(illegal.status === "rejected" && illegal.code === "ILLEGAL_MOVE", "a refusal is not a handler error");
  const failure = await match.playChecked("Alice", move);
  assert(failure.status === "failed" && failure.message === "scoring failed" && !failure.stateMayHaveChanged,
    "an exception in a required consequence must be reported as a failure");
  assert(match.engine.session.saveToBase64() === before, "failed move changed the document");
  assert(match.engine.history.length === history && !published.length, "failed move published success effects");
  await match.play("Alice", { type: "pass" });
  assert(match.state.player === "Bob", "failed resolution left the match locked");
});

await test("invalid transition data and nested mutations cannot leak into the next rule", async () => {
  const match = await defineGame<Position, Moves, { size: number }>({
    ...rules,
    rules: [{
      name: "broken",
      resolve({ state, move }) {
        if (move.type === "pass") return { ...state, bonus: NaN };
        // @ts-expect-error a JavaScript rule cannot mutate a nested position either
        state.pile.remaining = 0;
        return undefined;
      },
    }],
  }).create({ size: 3 });
  const before = match.engine.session.saveToBase64();
  for (const move of [{ type: "take", payload: { count: 1 } }, { type: "pass" }] as const) {
    const outcome = await match.playChecked("Alice", move);
    assert(outcome.status === "failed" && !outcome.stateMayHaveChanged, "invalid rule should fail before writing");
    assert(match.engine.session.saveToBase64() === before, "a broken rule changed the position");
  }
});

await test("a competing host write cannot be overwritten by a waiting move", async () => {
  const entered = gate();
  const resume = gate();
  const match = await defineGame<{ counter: number }, { increment: void }>({
    id: "delayed",
    setup: () => ({ counter: 0 }),
    moves: {
      increment: {
        async apply({ state }) {
          entered.open();
          await resume.wait;
          return { counter: state.counter + 1 };
        },
      },
    },
  }).create();
  const pending = match.playChecked("Alice", { type: "increment" });
  await entered.wait;
  await match.engine.dispatch("game:setPosition", { value: { counter: 7 } });
  const afterHostWrite = match.engine.session.saveToBase64();
  resume.open();
  const outcome = await pending;
  assert(outcome.status === "rejected" && outcome.code === "STALE_POSITION", "stale move was accepted");
  assert(match.engine.session.saveToBase64() === afterHostWrite && match.state.counter === 7,
    "stale move must preserve the intervening write");
});

await test("a non-settling rule fails without committing or running forever", async () => {
  const match = await defineGame({
    id: "loop",
    setup: () => ({ count: 0 }),
    moves: { start: { apply: () => ({ count: 1 }) } },
    rules: [{ name: "again", resolve: ({ state }) => ({ count: state.count + 1 }) }],
  }).create();
  const result = await match.playChecked("Alice", { type: "start" });
  assert(result.status === "failed" && result.message.includes("did not settle"), "expected a bounded failure");
  assert(match.state.count === 0, "a runaway rule must not publish its last intermediate result");
});

await test("fork, snapshot restore and storage resume continue the same executable game", async () => {
  let setups = 0;
  const installs: Engine[] = [];
  const notifications: Engine[] = [];
  const definition: GameDefinition<Position, Moves, { size: number }> = {
    ...rules,
    version: 2,
    setup(options, context) {
      setups++;
      return rules.setup(options, context);
    },
    rules: [{
      name: "double",
      resolve: ({ state, move }) => move.type === "take" && state.bonus === undefined
        ? { ...state, bonus: 2 * move.payload.count } : undefined,
    }],
    install(engine) {
      installs.push(engine);
      const observer = new RuleEngine(engine);
      engine.useRuleEngine(observer);
      observer.addRule("first-take",
        (_, action) => action?.type === "game:play" && (action.payload.move as GameMove<Moves>).type === "take",
        async (target: Engine) => {
          const score = (target.session.state.score as number | undefined) ?? 0;
          await target.dispatch("game:setState", { key: "score", value: score + 1 });
        },
        { once: true },
      );
      const stop = engine.observeAction(() => {
        if (engine.session.state.score !== 1) return;
        stop();
        notifications.push(engine);
      });
    },
  };
  const live = await defineGame(definition).create({ size: 6 });
  await live.play("Alice", { type: "pass" });
  await live.engine.ruleEngine!.whenIdle();
  const saved: GameSnapshot = JSON.parse(JSON.stringify(live.snapshot()));
  const storage = new MemoryAdapter();
  await live.persist(storage, "round", "Bob to play");
  const game = defineGame(definition);
  const branch = live.fork();
  const restored = game.restore(saved);
  const resumed = await game.resume(storage, "round");
  assert(resumed !== null, "missing saved match");
  const matches = [branch, restored, resumed, live];
  assert(setups === 1 && installs.length === 4 && new Set(installs).size === 4,
    "setup should only run once; each Engine should install its own runtime once");
  assert(branch.engine.history.length === 0 && resumed.engine.history.length === 0,
    "fork and resume should start with clean local histories");
  assert(restored.engine.history.length === live.engine.history.length, "restore lost the snapshot's action log");
  const restoredCommand = restored.engine.history[1].payload;
  assert(Object.isFrozen(restoredCommand) && Object.isFrozen(restoredCommand.move),
    "restoring history made an accepted command mutable");
  saved.engine.history[1].payload.player = "Mallory";
  assert(restored.engine.history[1].payload.player === "Alice" && live.engine.history[1].payload.player === "Alice",
    "snapshot payloads must not alias either match's history");
  for (const match of matches) {
    assert(match.engine.session.saveToBase64() === saved.engine.crdt, "reconstruction rewrote the position");
    const take: GameMove<Moves> = { type: "take", payload: { count: 2 } };
    const wrongTurn = await match.playChecked("Alice", take);
    assert(wrongTurn.status === "rejected" && wrongTurn.code === "ILLEGAL_MOVE", "lost turn validation");
    const result = await match.playChecked("Bob", take);
    await match.engine.ruleEngine!.whenIdle();
    assert(result.status === "accepted" && result.appliedRules.join() === "double", "lost staged rules");
    assert(match.state.pile.remaining === 4 && match.state.bonus === 4, "continuations diverged");
    assert(match.engine.session.state.score === 1, "post-commit rule did not score on its own Engine");
    if (match !== live) assert(live.state.pile.remaining === 6, "a continuation changed its parent");
  }
  assert(notifications.length === 4 && new Set(notifications).size === 4, "observers were shared or duplicated");
  const next = resumed.fork();
  await next.play("Bob", { type: "take", payload: { count: 1 } });
  await next.engine.ruleEngine!.whenIdle();
  assert(next.engine.session.state.score === 1 && resumed.state.pile.remaining === 4,
    "a fork of a resumed match lost a fired rule or modified its parent");
});

await test("incompatible saves and malformed positions fail before runtime installation", async () => {
  const match = await defineGame(rules).create({ size: 3 });
  const saved = match.snapshot();
  const storage = new MemoryAdapter();
  await match.persist(storage, "round");
  let installs = 0;
  const install = () => { installs++; };
  const other = defineGame({ ...rules, id: "other", install });
  const updated = defineGame({ ...rules, version: 2, install });
  const original = defineGame({ ...rules, install });
  assert(await original.resume(storage, "missing") === null, "missing save should not create a match");
  await expectError(() => other.restore(saved), /Incompatible game snapshot/);
  await expectError(() => updated.restore(saved), /Incompatible game snapshot/);
  await expectError(() => other.restore({ ...saved, gameId: other.id }), /Incompatible game document/);
  await expectError(() => updated.resume(storage, "round"), /Incompatible game document/);
  await expectError(() => other.resume(storage, "round"), /Incompatible game document/);
  await expectError(() => original.restore({ ...saved, engine: { ...saved.engine, crdt: "" } }), /Invalid game snapshot/);
  await expectError(() => original.restore({ ...saved, engine: { ...saved.engine, history: [{}] } }), /Invalid game snapshot/);
  await new Engine().useStorage(storage).persist("untagged");
  await expectError(() => original.resume(storage, "untagged"), /Incompatible game document/);
  // Model a damaged save independently of the match's write guards.
  const damaged = new Engine({
    localActions: { "test:damage": engine => engine.session.change("test:damage", doc => { doc.game = []; }) },
  }).restore(saved.engine);
  await damaged.dispatch("test:damage");
  await expectError(() => original.restore({ ...saved, engine: damaged.snapshot() }), /valid position/);
  await damaged.shutdown();
  assert(installs === 0, "invalid inputs ran installation code");
  // @ts-expect-error JavaScript callers still get a runtime check for asynchronous installation
  const asynchronous = defineGame({ ...rules, async install() { throw new Error("late failure"); } });
  await expectError(() => asynchronous.restore(saved), /install must be synchronous/);
});

await test("capture refuses in-flight dispatches and post-commit rules", async () => {
  const entered = gate();
  const resume = gate();
  const game = defineGame({
    ...rules,
    install(engine) {
      const observer = new RuleEngine(engine);
      engine.useRuleEngine(observer);
      observer.addRule("pending", (_, action) => action?.type === "game:play", async () => {
        entered.open();
        await resume.wait;
      });
    },
  });
  const match = await game.create({ size: 3 });
  const storage = new MemoryAdapter();
  let blockedDuringWrite = false;
  match.engine.on("state:updated", () => {
    try {
      match.snapshot();
    } catch {
      blockedDuringWrite = true;
    }
  });
  await match.play("Alice", { type: "pass" });
  await entered.wait;
  assert(blockedDuringWrite, "captured the new document before its action entered history");
  await expectError(() => match.snapshot(), /in flight/);
  await expectError(() => match.fork(), /in flight/);
  await expectError(() => match.persist(storage), /in flight/);
  assert(await storage.load("autosave") === null, "rejected capture wrote a save");
  resume.open();
  await match.engine.ruleEngine!.whenIdle();
  await match.persist(storage);
  assert((await game.resume(storage))?.state.player === "Bob", "settled match could not resume");
});

await test("engine-local handlers resolve nested mutations on the executing branch", async () => {
  const parent = new Engine({
    localActions: {
      "test:outer": (_engine, payload, context) => context!.mutate("debug:log", payload),
      "debug:log": (_engine, { value }, context) => context!.mutate("game:setState", { key: "mark", value }),
    },
  });
  const branch = parent.fork();
  await branch.dispatch("test:outer", { value: 7 });
  assert(branch.session.state.mark === 7 && parent.session.state.mark === undefined,
    "nested local dispatch must use the branch's own document");
  assert(branch.history.length === 1 && parent.history.length === 0, "only the outer action belongs in history");
  const plain = new Engine();
  await plain.dispatch("debug:log", { value: 2 });
  assert(plain.session.state.mark === undefined, "local handler must not change shared registry behavior");
});

console.log(`\n${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);

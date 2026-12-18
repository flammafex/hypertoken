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

import { deepStrictEqual, match, notStrictEqual, ok, rejects, strictEqual, throws } from "node:assert/strict";
import { ImmutableString, stats } from "@automerge/automerge";
import { defineGame, GameReplayDivergenceError } from "../core/index.js";
import { Engine } from "../engine/index.js";
import type { DeepReadonly, GameInstance, GameMove, GameRandom, GameReplayCheckpoint, MoveOutcome } from "../core/index.js";
import { MemoryAdapter } from "../core/storage/MemoryAdapter.js";

let passed = 0;
let failed = 0;

async function test(name: string, run: () => Promise<void>) {
  try {
    await run();
    passed++;
    console.log(`✓ ${name}`);
  } catch (error) {
    failed++;
    console.error(`✗ ${name}`, error);
  }
}

const players = ["Alice", "Bob"] as const;
type Player = (typeof players)[number];
type Position = {
  turn: Player;
  deck: number[];
  hands: Record<Player, number[]>;
  scores: Record<Player, number>;
  pendingScore: boolean;
};
type Options = { deck: { ranks: number[] } };
type Moves = { draw: { request: { count: number } }; wait: void };
type View = { hand: number[]; score: number; remaining: number };
type Match = GameInstance<Position, Moves, View>;
type Decision = { player: string; move: GameMove<Moves> };

const options = (): Options => ({ deck: { ranks: [1, 2, 3, 4, 5, 6, 7] } });
const draw = (count = 1) => ({ type: "draw" as const, payload: { request: { count } } });
const wait = { type: "wait" } as const;

function hiddenCards(hooks: {
  setup?: (options: Options | void) => void;
  setupPosition?: (state: Position) => Position;
  install?: (engine: Engine) => void;
  beforeScore?: () => void | Promise<void>;
  afterScore?: (state: DeepReadonly<Position>, random: GameRandom) => DeepReadonly<Position>;
  ruleName?: string;
  legalMoves?: (view: DeepReadonly<View>) => GameMove<Moves>[];
} = {}) {
  return defineGame<Position, Moves, Options | void, View>({
    id: "hidden-cards",
    version: 3,
    setup(input, { random }) {
      hooks.setup?.(input);
      const [alice, bob, ...deck] = random.shuffle((input ?? options()).deck.ranks);
      const state: Position = {
        turn: "Alice", deck, hands: { Alice: [alice], Bob: [bob] },
        scores: { Alice: alice, Bob: bob }, pendingScore: false,
      };
      return hooks.setupPosition?.(state) ?? state;
    },
    moves: {
      wait: { apply: ({ state }) => ({ ...state }) },
      draw: {
        apply({ state, random }, { request }) {
          const deck = [...state.deck];
          const hand = [...state.hands[state.turn]];
          for (let i = 0; i < request.count; i++) hand.push(deck.splice(random.int(deck.length), 1)[0]);
          return { ...state, deck, hands: { ...state.hands, [state.turn]: hand }, pendingScore: true };
        },
      },
    },
    rules: [{
      name: hooks.ruleName ?? "score-and-pass",
      async resolve({ state, random }) {
        if (!state.pendingScore) return;
        await hooks.beforeScore?.();
        const { turn } = state;
        const award = state.hands[turn].at(-1)! + random.int(10);
        const next: DeepReadonly<Position> = {
          ...state, scores: { ...state.scores, [turn]: state.scores[turn] + award },
          turn: turn === "Alice" ? "Bob" : "Alice", pendingScore: false,
        };
        return hooks.afterScore?.(next, random) ?? next;
      },
    }],
    observations: {
      players: () => players,
      status({ deck, turn, scores }) {
        return deck.length > 2
          ? { phase: "playing", activePlayers: [turn] }
          : { phase: "finished", winners: players.filter(seat => scores[seat] > scores[seat === "Alice" ? "Bob" : "Alice"]) };
      },
      view: ({ player, state }) => ({
        hand: state.hands[player as Player], score: state.scores[player as Player], remaining: state.deck.length,
      }),
      legalMoves: ({ view }) => hooks.legalMoves?.(view) ?? [draw(), wait],
    },
    install: hooks.install,
  });
}

async function capture(decisions: readonly Decision[] = []) {
  const live = await hiddenCards().create(options(), { seed: 0, record: true });
  for (const { player, move } of decisions) await live.play(player, move);
  return live.exportRecord();
}

function jsonCopy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

function gate() {
  let open!: () => void;
  const wait = new Promise<void>(resolve => { open = resolve; });
  return { open, wait };
}

function assertDeepFrozen(value: unknown) {
  if (value !== null && typeof value === "object") {
    ok(Object.isFrozen(value), "a nested record value is mutable");
    for (const part of Object.values(value)) assertDeepFrozen(part);
  }
}

function assertCheckpoint(checkpoint: GameReplayCheckpoint) {
  ok(typeof checkpoint.position === "string" && checkpoint.position.length > 0);
  ok(Number.isInteger(checkpoint.cursor) && checkpoint.cursor >= 0 && checkpoint.cursor < 2 ** 32);
  ok(typeof checkpoint.observations === "string" && checkpoint.observations.length > 0);
}

function samePosition(actual: Match, expected: Match, label: string) {
  deepStrictEqual(actual.state, expected.state, `${label}: host position`);
  for (const player of players) {
    // Includes public outcome, private view, and the player's current legal menu.
    deepStrictEqual(actual.forPlayer(player).observe(), expected.forPlayer(player).observe(), `${label}: ${player}`);
  }
}

await test("every JSON record prefix replays settled outcomes, hidden views and future draws", async () => {
  const observed = new WeakMap<Engine, MoveOutcome[]>();
  const game = hiddenCards({
    install(engine) {
      const outcomes: MoveOutcome[] = [];
      observed.set(engine, outcomes);
      engine.on("engine:action", ({ payload }) => {
        const action = payload.payload;
        if (action.type === "game:play") outcomes.push(action.result);
      });
    },
  });
  const live = await game.create(options(), { seed: 0, record: true });
  const alice = live.forPlayer("Alice");
  ok(!("exportRecord" in alice) && !("exportRecord" in alice.observe()), "a player can access host records");
  notStrictEqual(alice.observe().view.hand[0], live.observe("Bob").view.hand[0]);
  deepStrictEqual(alice.observe().view, { hand: live.state.hands.Alice, score: live.state.scores.Alice, remaining: 5 });

  const decisions: Decision[] = [
    { player: "Alice", move: wait },
    { player: "Alice", move: draw() },
    { player: "Bob", move: draw() },
    { player: "Alice", move: draw() },
  ];
  const submit = [
    () => live.play("Alice", wait),
    async () => deepStrictEqual(await alice.play(draw()), { status: "accepted" }),
    async () => deepStrictEqual(await live.engine.dispatch("game:play", decisions[2]),
      { status: "accepted", appliedRules: ["score-and-pass"] }),
    async () => deepStrictEqual(await live.playChecked("Alice", draw()),
      { status: "accepted", appliedRules: ["score-and-pass"] }),
  ];
  const initial = live.state;
  const initialCheckpoint = live.exportRecord().initial;
  assertCheckpoint(initialCheckpoint);
  for (let prefix = 0; prefix <= decisions.length; prefix++) {
    const label = `prefix ${prefix}`;
    const data = live.exportRecord();
    deepStrictEqual(data, {
      format: "hypertoken.game-record", version: 2, gameId: "hidden-cards", gameVersion: 3,
      seed: 0, options: options(), initial: initialCheckpoint,
      decisions: decisions.slice(0, prefix).map((decision, i) => ({
        ...decision, after: data.decisions[i]?.after, appliedRules: i === 0 ? [] : ["score-and-pass"],
      })),
    }, label);
    for (const { after } of data.decisions) assertCheckpoint(after);
    const replayed = await game.replay(jsonCopy(data));
    strictEqual(replayed.seed, 0);
    samePosition(replayed, live, label);
    deepStrictEqual(observed.get(replayed.engine), observed.get(live.engine), `${label}: authoritative outcomes`);
    deepStrictEqual(replayed.exportRecord(), data);
    if (prefix === decisions.length) {
      strictEqual(replayed.observe("Alice").status.phase, "finished");
      break;
    }

    const next = decisions[prefix];
    const continuation = await replayed.playChecked(next.player, next.move);
    const changes = stats(live.engine.session.state).numChanges;
    await submit[prefix]();
    strictEqual(stats(live.engine.session.state).numChanges, changes + 1,
      `${label}: journal and any position/cursor changes must be atomic`);
    if (prefix === 0) {
      deepStrictEqual(live.state, initial, "wait must be an accepted no-op");
      deepStrictEqual(live.exportRecord().decisions[0].after, initialCheckpoint);
    }
    deepStrictEqual(continuation, observed.get(live.engine)?.[prefix], `${label}: continuation outcome`);
    samePosition(replayed, live, `${label} continued`);
    deepStrictEqual(replayed.exportRecord(), live.exportRecord());
    strictEqual(data.decisions.length, prefix, "an older export grew after continuation");
  }
});

await test("the frozen record is detached from setup options, in-flight decisions and Engine history", async () => {
  const setupInputs: (Options | void)[] = [];
  const entered = gate();
  const release = gate();
  const game = hiddenCards({
    setup(input) { setupInputs.push(input); },
    beforeScore() { entered.open(); return release.wait; },
  });
  const supplied = options();
  const match = await game.create(supplied, { seed: 0, record: true });
  const [seenOptions] = setupInputs;
  ok(seenOptions);
  notStrictEqual(seenOptions, supplied);
  notStrictEqual(seenOptions.deck.ranks, supplied.deck.ranks);
  supplied.deck.ranks[0] = 99;
  const submitted = { player: "Alice", move: draw() };
  const pending = match.engine.dispatch("game:play", submitted);
  try {
    ok(await Promise.race([entered.wait.then(() => true), pending.then(() => false)]), "scoring rule never entered");
    throws(() => match.exportRecord());
    submitted.player = "Bob";
    submitted.move.payload.request.count = 99;
  } finally {
    release.open();
    await pending;
  }
  const history = match.engine.history;
  const play = history.find(action => action.type === "game:play");
  ok(play);
  play.payload = { player: "Bob", move: wait };
  history.splice(0);
  const data = match.exportRecord();
  deepStrictEqual(data, await capture([{ player: "Alice", move: draw() }]));
  assertDeepFrozen(data);
  samePosition(await game.replay(jsonCopy(data)), match, "after caller and history edits");
});

await test("replay detaches its entire input before the first asynchronous decision", async () => {
  const entered = gate();
  const release = gate();
  const game = hiddenCards({ beforeScore() { entered.open(); return release.wait; } });
  const decisions = [{ player: "Alice", move: draw() }, { player: "Bob", move: draw() }];
  const expected = await capture(decisions);
  const input = {
    ...jsonCopy(expected),
    options: options(),
    decisions: expected.decisions.map(decision => ({ ...decision, move: draw(), after: { ...decision.after } })),
  };
  const pending = game.replay(input);
  try {
    ok(await Promise.race([entered.wait.then(() => true), pending.then(() => false)]), "scoring rule never entered");
    input.options.deck.ranks[0] = 99;
    input.decisions[0].after.position = "changed after replay began";
    input.decisions[1].move.payload.request.count = 99;
    input.decisions.pop();
  } finally {
    release.open();
    await pending;
  }
  deepStrictEqual((await pending).exportRecord(), expected);
});

await test("invalid records are fully rejected before setup or install", async () => {
  let setups = 0;
  let installs = 0;
  const game = hiddenCards({ setup() { setups++; }, install() { installs++; } });
  const base = await capture([{ player: "Alice", move: wait }]);
  const { seed: _omitted, ...withoutSeed } = base;
  const { initial: _initial, ...withoutInitial } = base;
  const [valid] = base.decisions;
  const { after: _after, ...withoutAfter } = valid;
  const { appliedRules: _rules, ...withoutRules } = valid;
  const { player: _player, ...withoutPlayer } = valid;
  const malformed: [string, unknown][] = [
    ["null", null],
    ["array", [base]],
    ["format", { ...base, format: "hypertoken.game-snapshot" }],
    ["legacy format version", { ...withoutInitial, version: 1, decisions: [{ player: "Alice", move: wait }] }],
    ["unknown format version", { ...base, version: 3 }],
    ["game identity", { ...base, gameId: "different-game" }],
    ["game version", { ...base, gameVersion: 1 }],
    ["absent seed", withoutSeed],
    ...[-1, 0.5, 2 ** 32, "0"].map((seed): [string, unknown] => [`seed ${seed}`, { ...base, seed }]),
    ["non-JSON options", { ...base, options: { deck: { ranks: [1, undefined] } } }],
    ["absent initial checkpoint", withoutInitial],
    ["invalid initial position digest", { ...base, initial: { ...base.initial, position: 1 } }],
    ["invalid initial random cursor", { ...base, initial: { ...base.initial, cursor: 2 ** 32 } }],
    ["non-list decisions", { ...base, decisions: {} }],
    ...[
      null, withoutPlayer, { ...valid, player: 1 }, { ...valid, player: "" },
      { ...valid, move: [] }, { ...valid, move: {} }, { ...valid, move: { type: "" } },
      { ...valid, move: { type: "draw", payload: { count: Infinity } } },
      withoutAfter, { ...valid, after: { ...valid.after, observations: false } },
      withoutRules, { ...valid, appliedRules: "score-and-pass" }, { ...valid, appliedRules: [0] },
    ].map((decision, i): [string, unknown] => [`bad second decision ${i}`, { ...base, decisions: [valid, decision] }]),
  ];
  for (const [label, data] of malformed) {
    await rejects(game.replay(data), label);
    deepStrictEqual([setups, installs], [0, 0], `${label} ran setup or install`);
  }
});

await test("recorded setup options are strict JSON, with no options field for void setup", async () => {
  let setups = 0;
  const game = hiddenCards({ setup() { setups++; } });
  const circular = { self: {} };
  circular.self = circular;
  const badOptions = [
    { deck: { ranks: [undefined] } }, { deck: { ranks: [, 1] } }, { deck: { ranks: [NaN] } },
    { deck: { ranks: [1], extra: undefined } }, { deck: new Date(0) }, circular,
    { toJSON: options },
  ];
  for (const invalid of badOptions) {
    await rejects(game.create(invalid as Options, { seed: 0, record: true }));
  }
  strictEqual(setups, 0, "non-JSON options reached setup");
  const live = await game.create(undefined, { seed: 0, record: true });
  const { options: _omitted, ...expected } = await capture();
  deepStrictEqual(live.exportRecord(), expected);
  const replayed = await game.replay(jsonCopy(live.exportRecord()));
  samePosition(replayed, live, "void setup");
  deepStrictEqual(replayed.exportRecord(), expected);
});

await test("rejected and failed decisions are not recorded, and replay stops at the first bad decision", async () => {
  let accepted = 0;
  const game = hiddenCards({
    beforeScore() { throw new Error("score unavailable"); },
    install(engine) {
      engine.on("engine:action", ({ payload }) => { if (payload.payload.type === "game:play") accepted++; });
    },
  });
  const live = await game.create(options(), { seed: 0, record: true });
  const empty = live.exportRecord();
  const first = { player: "Alice", move: wait };
  await live.play(first.player, first.move);
  const prefix = live.exportRecord();
  const [acceptedWait] = prefix.decisions;
  const bad = [
    { player: "Alice", move: { type: "unknown" } },
    { player: "Bob", move: wait },
    { player: "Alice", move: draw() },
  ] as const;
  const statuses = [/UNKNOWN_MOVE/, /ILLEGAL_MOVE/, /failed/i];
  for (const [index, decision] of bad.entries()) {
    const outcome = await live.playChecked(decision.player, decision.move as GameMove<Moves>);
    match(outcome.status === "rejected" ? outcome.code : outcome.status, statuses[index]);
    deepStrictEqual(live.exportRecord(), prefix);

    const goodBefore = accepted;
    const input = { ...prefix, decisions: [acceptedWait, { ...acceptedWait, ...decision }, acceptedWait] };
    await rejects(game.replay(input), (error: Error) => {
      match(error.message, /\bdecision 1\b/i);
      match(error.message, statuses[index]);
      return true;
    });
    strictEqual(accepted, goodBefore + 1, "replay did not stop before the legal suffix");
  }

  await rejects(game.replay({ ...empty, decisions: [{ ...acceptedWait, move: draw(2) }] }), /\bdecision 0\b.*ILLEGAL_MOVE/i);
});

await test("replay reports the first setup or accepted-step divergence without applying the suffix", async () => {
  const live = await hiddenCards().create(options(), { seed: 0, record: true });
  await live.play("Alice", draw());
  const firstPosition = live.state;
  await live.play("Bob", draw());
  const record = live.exportRecord();

  type Scenario = [number | null, GameReplayDivergenceError["component"], Parameters<typeof hiddenCards>[0]];
  const scenarios: Scenario[] = [
    [null, "position", { setupPosition: state => ({ ...state, pendingScore: true }) }],
    [0, "position", { afterScore: state => ({ ...state, deck: [...state.deck].reverse() }) }],
    [0, "random", { afterScore(state, random) { random.next(); return state; } }],
    [0, "observations", { legalMoves: view => view.remaining === 5 ? [draw(), wait] : [wait, draw()] }],
    [0, "rules", { ruleName: "score-and-switch" }],
  ];
  for (const [index, component, hooks] of scenarios) {
    let draws = 0;
    const drifted = hiddenCards({ ...hooks, beforeScore() { draws++; } });
    if (index !== null) {
      const probe = await drifted.create(options(), { seed: 0, record: true });
      deepStrictEqual(probe.exportRecord().initial, record.initial);
      await probe.play("Alice", draw()); // Still a legal, accepted decision under the changed definition.
      if (component !== "position") deepStrictEqual(probe.state, firstPosition);
    }
    draws = 0;
    await rejects(drifted.replay(jsonCopy(record)), error => {
      ok(error instanceof GameReplayDivergenceError);
      strictEqual(error.decisionIndex, index);
      strictEqual(error.component, component);
      return true;
    });
    strictEqual(draws, index === null ? 0 : 1, `${component}: replay reached an unexpected draw`);
  }
});

await test("v2 fingerprints preserve UTF-8, escapes, nested numeric keys and long views", async () => {
  const game = defineGame({
    id: "v2-utf8",
    setup: () => ({ z: "©東京🎲", a: [false, null, -0, 1.25e-7, "a\n\"b"], map: { "2": 1, "10": 2 } }),
    moves: { pass: { apply: ({ state }) => state } },
    observations: {
      players: () => ["Zoë"],
      status: () => ({ phase: "playing", activePlayers: ["Zoë"] }),
      view: ({ state }) => ({ text: state.z, symbols: "\ud800", pattern: "🂡".repeat(512) }),
      legalMoves: () => [{ type: "pass" }],
    },
  });
  const match = await game.create(undefined, { seed: 0, record: true });
  // Captured with the Phase 7 BigInt implementation (tree f723f7b).
  deepStrictEqual(match.exportRecord().initial, {
    position: "20ff9bf509bc347e", cursor: 0, observations: "9bf618dc97325225",
  });
  await match.close();
});

await test("position fingerprints ignore object field order, not array order", async () => {
  // The previous test reverses deck/menu arrays. Reorder only object fields here.
  const reorder = ({ turn, deck, hands, scores, pendingScore }: DeepReadonly<Position>): Position => ({
    pendingScore, scores: { Bob: scores.Bob, Alice: scores.Alice },
    hands: { Bob: [...hands.Bob], Alice: [...hands.Alice] }, deck: [...deck], turn,
  });
  const live = await hiddenCards().create(options(), { seed: 0, record: true });
  await live.play("Alice", draw());
  const expected = live.exportRecord();
  const reordered = await hiddenCards({ setupPosition: reorder, afterScore: reorder }).replay(jsonCopy(expected));
  samePosition(reordered, live, "reordered objects");
  deepStrictEqual(reordered.exportRecord(), expected);
});

await test("recorded observation checkpoints match live views and menus derived from object keys", async () => {
  const game = defineGame<{ fields: Record<string, number> }, { reorder: string }, void, { keys: string[] }>({
    id: "ordered-observation",
    setup: () => ({ fields: { z: 1, a: 2 } }),
    moves: { reorder: { apply: () => ({ fields: { a: 2, z: 1, m: 3 } }) } },
    observations: {
      players: () => ["Alice"],
      status: () => ({ phase: "playing", activePlayers: ["Alice"] }),
      view: ({ state }) => ({ keys: Object.keys(state.fields) }),
      legalMoves: ({ view }) => view.keys.map(payload => ({ type: "reorder" as const, payload })),
    },
  });
  const plain = await game.create(undefined, { seed: 0 });
  const recorded = await game.create(undefined, { seed: 0, record: true });
  const initial = plain.observe("Alice");
  deepStrictEqual(initial.view.keys, ["a", "z"]);
  deepStrictEqual(initial.legalMoves.map(move => move.payload), initial.view.keys);
  deepStrictEqual(recorded.observe("Alice"), initial);
  const move = initial.legalMoves[0];
  await plain.play("Alice", move);
  deepStrictEqual(await recorded.playChecked("Alice", move), { status: "accepted", appliedRules: [] });
  const after = plain.observe("Alice");
  deepStrictEqual(after.view.keys, ["a", "m", "z"]);
  deepStrictEqual(after.legalMoves.map(move => move.payload), after.view.keys);
  deepStrictEqual(recorded.observe("Alice"), after);
  const restored = game.restore(jsonCopy(recorded.snapshot()));
  const replayed = await game.replay(jsonCopy(recorded.exportRecord()));
  deepStrictEqual(restored.observe("Alice"), after);
  deepStrictEqual(replayed.observe("Alice"), after);
});

await test("rules see callback order while the committed position, menu and replay see document order", async () => {
  type State = { fields: Record<string, number>; settled: boolean };
  const game = defineGame<State, { submit: void }, void, { keys: string[] }>({
    id: "ordered-rules",
    setup: () => ({ fields: {}, settled: true }),
    moves: { submit: { apply: () => ({ fields: { z: 0, a: 1 }, settled: false }) } },
    rules: [{
      name: "add-fields",
      resolve({ state }) {
        if (state.settled) return;
        deepStrictEqual(Object.keys(state.fields), ["z", "a"]);
        return { fields: { ...state.fields, 2: 2, 10: 3, m: 4 }, settled: true };
      },
    }],
    observations: {
      players: () => ["A"],
      status: () => ({ phase: "playing", activePlayers: ["A"] }),
      view: ({ state }) => ({ keys: Object.keys(state.fields) }),
      legalMoves: () => [{ type: "submit" }],
    },
  });
  const live = await game.create(undefined, { seed: 3, record: true });
  await live.play("A", { type: "submit" });
  const restored = game.restore(live.snapshot());
  const replayed = await game.replay(live.exportRecord());
  for (const match of [live, restored, replayed]) {
    deepStrictEqual(match.observe("A").view.keys, ["2", "10", "a", "m", "z"]);
    strictEqual(String(match.engine.session.state.game),
      '{"cursor":3,"position":{"fields":{"10":3,"2":2,"a":1,"m":4,"z":0},"settled":true}}');
    await match.close();
  }
});

await test("a non-game document write invalidates export, including a reentrant state observer", async () => {
  const game = hiddenCards();
  const live = await game.create(options(), { seed: 0, record: true });
  const clean = live.exportRecord();
  await live.engine.dispatch("game:setState", { key: "hostNote", value: true });
  throws(() => live.exportRecord());
  await live.play("Alice", draw());
  throws(() => live.exportRecord(), "a later accepted move must not rebase an invalid journal");

  const reentrant = await game.replay(jsonCopy(clean));
  let hostWrite: Promise<unknown> | undefined;
  const write = () => {
    reentrant.engine.off("state:updated", write);
    hostWrite = reentrant.engine.dispatch("game:setState", { key: "hostNote", value: true });
  };
  reentrant.engine.on("state:updated", write);
  deepStrictEqual(await reentrant.playChecked("Alice", draw()), { status: "accepted", appliedRules: ["score-and-pass"] });
  ok(hostWrite, "the state observer did not attempt a reentrant write");
  await hostWrite;
  strictEqual(reentrant.engine.session.state.hostNote, true);
  throws(() => reentrant.exportRecord(), "the reentrant write was mistaken for part of the move");
  deepStrictEqual((await game.replay(jsonCopy(clean))).exportRecord(), clean);

  let installWrite: Promise<unknown> | undefined;
  const writingGame = hiddenCards({
    install(engine) { installWrite = engine.dispatch("game:setState", { key: "hostNote", value: true }); },
  });
  const installed = await writingGame.create(options(), { seed: 0, record: true });
  await installWrite;
  strictEqual(installed.engine.session.state.hostNote, true);
  throws(() => installed.exportRecord(), "an install write fell inside the recording baseline");

  const storage = new MemoryAdapter();
  for (const [name, invalid] of [["host", live], ["reentrant", reentrant], ["install", installed]] as const) {
    throws(() => invalid.fork(), `${name}: invalid journal could be forked`);
    throws(() => invalid.snapshot(), `${name}: invalid journal could be snapshotted`);
    await rejects(invalid.persist(storage, name), `${name}: invalid journal could be persisted`);
    strictEqual(await game.resume(storage, name), null, `${name}: invalid persist wrote a save`);
  }
});

await test("recording is opt-in and recorded forks, restores, resumes and compaction preserve the prefix", async () => {
  const game = hiddenCards();
  const storage = new MemoryAdapter();
  const plain = await game.create(options(), { seed: 0 });
  // @ts-expect-error the host did not enable recording
  throws(() => plain.exportRecord());
  await plain.persist(storage, "plain");
  const plainResume = await game.resume(storage, "plain");
  ok(plainResume);
  for (const continuation of [plain.fork(), game.restore(jsonCopy(plain.snapshot())), plainResume]) {
    ok(!continuation.recording);
    // @ts-expect-error the save carried no journal
    throws(() => continuation.exportRecord());
    await continuation.play("Alice", draw());
    // @ts-expect-error playing a move does not enable recording
    throws(() => continuation.exportRecord(), "a later decision started a missing journal");
  }

  const live = await game.create(options(), { seed: 0, record: true });
  await live.play("Alice", draw());
  const savedRecord = live.exportRecord();
  const saved = jsonCopy(live.snapshot());
  await live.persist(storage, "replay-test");
  const resumed = await game.resume(storage, "replay-test");
  ok(resumed);
  const compacted = live.fork();
  let attemptedCapture = false;
  compacted.engine.once("state:updated", () => {
    attemptedCapture = true;
    try {
      compacted.exportRecord();
    } catch {
      // Capture may temporarily refuse while the new epoch is being published.
    }
  });
  compacted.engine.compact();
  ok(attemptedCapture, "compaction did not publish a state update");
  const continuations = [
    ["forked", live.fork()], ["restored", game.restore(saved)], ["resumed", resumed], ["compacted", compacted],
  ] as const;
  for (const [i, [label, continuation]] of continuations.entries()) {
    ok(continuation.recording);
    samePosition(continuation, live, label);
    deepStrictEqual(continuation.exportRecord(), savedRecord, `${label}: copied prefix`);
    const suffix = i % 2 === 0 ? [draw()] : [wait, draw()];
    for (const move of suffix) await continuation.play("Bob", move);
    const continued = continuation.exportRecord();
    deepStrictEqual(continued.decisions.slice(0, savedRecord.decisions.length), savedRecord.decisions);
    deepStrictEqual(continued.decisions.slice(savedRecord.decisions.length).map(({ player, move }) => ({ player, move })),
      suffix.map(move => ({ player: "Bob", move })));
    const replayed = await game.replay(jsonCopy(continued));
    samePosition(replayed, continuation, `${label}: replay of the continued journal`);
    deepStrictEqual(replayed.exportRecord(), continued);
    deepStrictEqual(live.exportRecord(), savedRecord, `${label}: continuation changed the parent`);
  }
  samePosition(await game.replay(jsonCopy(savedRecord)), live, "separately captured record");
});

await test("restore and resume reject malformed or mismatched saved journals before install", async () => {
  const live = await hiddenCards().create(options(), { seed: 0, record: true });
  await live.play("Alice", draw());
  const saved = live.snapshot();
  const { cursor, position } = JSON.parse(String(live.engine.session.state.game));
  const stored = (value: object) => new ImmutableString(JSON.stringify(value));
  const storage = new MemoryAdapter();
  let installs = 0;
  const loader = hiddenCards({ install() { installs++; } });
  for (const [name, key, value] of [
    ["position", "game", stored({ cursor, position: { ...position, pendingScore: true } })],
    ["cursor", "game", stored({ cursor: (cursor + 1) >>> 0, position })],
    ["malformed", "gameRecord", { header: null, decisions: [] }],
  ] as const) {
    // A raw Engine bypasses the match's checks and capture guard. The loader must still refuse the save.
    const raw = new Engine({
      localActions: { "test:write": engine => engine.session.change("test:write", doc => { doc[key] = value; }) },
    }).restore(jsonCopy(saved.engine));
    await raw.dispatch("test:write");
    await raw.useStorage(storage).persist(name);
    throws(() => loader.restore({ ...saved, engine: raw.snapshot() }), name);
    await rejects(loader.resume(storage, name), name);
  }
  strictEqual(installs, 0, "invalid saved journals ran install");
});

console.log(`\n${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);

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

import { deepStrictEqual, notStrictEqual, ok, rejects, strictEqual, throws } from "node:assert/strict";
import { ImmutableString, isImmutableString, stats } from "@automerge/automerge";
import { defineGame, type GameDefinition, type GameInstance, type GameRandom, type GameSnapshot } from "../core/index.js";
import { Engine, mulberry32 } from "../engine/index.js";
import { MemoryAdapter } from "../core/storage/MemoryAdapter.js";

const UINT32 = 2 ** 32;
const MULBERRY_STEP = 0x6D2B79F5;
const ZERO_WORDS = [1144304738, 1416247, 958946056];
const MAX_WORDS = [3850105811, 813802916, 3073704848];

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

type RandomMetadata = { algorithm: string; seed: number; cursor: number };

// The seed is fixed in the tag. The cursor is stored with the position.
function metadata(match: { engine: Engine }): RandomMetadata {
  const { gameDefinition, game } = match.engine.session.state as { gameDefinition?: { random?: RandomMetadata }; game?: unknown };
  const random = gameDefinition?.random;
  ok(random && isImmutableString(game), "missing random metadata");
  const { algorithm, seed } = random;
  return { algorithm, seed, cursor: JSON.parse(game.val).cursor };
}

await test("uint32 seeds pin the mulberry32-v1 stream and omitted seeds are reusable", async () => {
  const game = defineGame({
    id: "seed-vector",
    setup({ round }: { round: number }, { random }) {
      // Bad bounds cannot consume the first word of the pinned stream.
      for (const max of [-1, 0, 0.5, NaN, Infinity, UINT32 + 1]) throws(() => random.int(max));
      const rolls = [random.next() * UINT32, random.next() * UINT32, random.int(UINT32)];
      strictEqual(random.int(1), 0);
      return { round, rolls };
    },
    moves: {},
  });
  const options = { round: 7 };
  for (const [seed, words] of [[0, ZERO_WORDS], [UINT32 - 1, MAX_WORDS]] as const) {
    const match = await game.create(options, { seed });
    strictEqual(match.seed, seed);
    deepStrictEqual(match.state, { round: 7, rolls: words });
  }
  for (const seed of [-1, 1.5, UINT32, NaN, Infinity]) await rejects(game.create(options, { seed }));
  const automatic = await game.create(options);
  ok(Number.isInteger(automatic.seed) && automatic.seed >= 0 && automatic.seed < UINT32);
  const replay = await game.create(options, { seed: automatic.seed });
  deepStrictEqual(replay.state, automatic.state);
  deepStrictEqual(metadata(replay), metadata(automatic));
});

await test("bounded integers discard out-of-range words instead of reducing each word modulo the bound", async () => {
  const bound = 2 ** 31 + 1;
  const game = defineGame({
    id: "bounded-ints",
    setup: (_, { random }) => ({ rolls: [random.int(bound), random.int(bound), random.int(bound)] }),
    moves: {},
  });
  const match = await game.create(undefined, { seed: 1 });
  // Seed 1 starts with 2693262067, above this bound. Six of the first nine words
  // are rejected, leaving the second, sixth and ninth as the three results.
  deepStrictEqual(match.state.rolls, [11749833, 1207330352, 1828783984]);
  strictEqual(metadata(match).cursor, (1 + 9 * MULBERRY_STEP) >>> 0);
});

function noRandom(context: object) {
  ok(!("random" in context) && !("seed" in context), "random data crossed the host boundary");
}

type DeckState = { deck: number[]; last: number; score: number; needsScore: boolean };
type DeckMoves = { draw: number };
type DeckView = { card: number | null; score: number };
type DeckMatch = GameInstance<DeckState, DeckMoves, DeckView>;
const deck = Object.freeze([1, 2, 3, 4, 5]);
const deckDefinition: GameDefinition<DeckState, DeckMoves, void, DeckView> = {
  id: "random-deck",
  setup(_, { random }) {
    const shuffled = random.shuffle(deck);
    notStrictEqual(shuffled, deck);
    deepStrictEqual([...shuffled].sort(), deck);
    return { deck: shuffled, last: 0, score: 0, needsScore: false };
  },
  observations: {
    players: () => ["Alice"],
    status: () => ({ phase: "playing", activePlayers: ["Alice"] }),
    view(context) {
      noRandom(context);
      noRandom(context.state);
      return { card: context.state.deck[0] ?? null, score: context.state.score };
    },
    legalMoves(context) {
      noRandom(context);
      return context.view.card === null ? [] : [{ type: "draw", payload: context.view.card }];
    },
  },
  moves: {
    draw: {
      validate(context, card) {
        noRandom(context);
        noRandom(context.state);
        return card === context.state.deck[0];
      },
      apply: ({ state, random }) => ({
        ...state, deck: state.deck.slice(1), last: random.next(), needsScore: true,
      }),
    },
  },
  rules: [{
    name: "score",
    resolve({ state, random }) {
      if (state.needsScore) return { ...state, score: random.next(), needsScore: false };
    },
  }],
};

async function deal(match: DeckMatch) {
  const seat = match.forPlayer("Alice");
  const before = seat.observe();
  noRandom(seat);
  noRandom(before);
  noRandom(before.view);
  noRandom(before.legalMoves[0]);
  const previous = metadata(match);
  const changes = stats(match.engine.session.state).numChanges;
  const result = await match.playChecked("Alice", before.legalMoves[0]);
  deepStrictEqual(result, { status: "accepted", appliedRules: ["score"] });
  const stream = mulberry32(previous.cursor);
  const state = match.state;
  strictEqual(state.last, stream(), "apply must see the first staged draw");
  strictEqual(state.score, stream(), "the fired rule must see the next staged draw");
  const random = metadata(match);
  deepStrictEqual(random, {
    algorithm: "mulberry32-v1", seed: match.seed, cursor: (previous.cursor + 2 * MULBERRY_STEP) >>> 0,
  });
  strictEqual(stats(match.engine.session.state).numChanges, changes + 1,
    "the new position and cursor must commit in the same change");
  return { before, result, random, state, after: seat.observe() };
}

await test("same seed and commands match through fork, JSON restore, storage and compaction", async () => {
  const game = defineGame(deckDefinition);
  const live = await game.create(undefined, { seed: 0 });
  const reference = await game.create(undefined, { seed: 0 });
  deepStrictEqual(await deal(live), await deal(reference));
  const saved: GameSnapshot = JSON.parse(JSON.stringify(live.snapshot()));
  const storage = new MemoryAdapter();
  await live.persist(storage, "round");
  const resumed = await game.resume(storage, "round");
  ok(resumed);
  const compacted = live.fork();
  compacted.engine.compact();
  const expected = [await deal(reference), await deal(reference)];
  for (const continuation of [live.fork(), game.restore(saved), resumed, compacted]) {
    strictEqual(continuation.seed, live.seed);
    deepStrictEqual(await deal(continuation), expected[0]);
    deepStrictEqual(await deal(continuation), expected[1]);
    strictEqual(live.engine.session.saveToBase64(), saved.engine.crdt, "a continuation mutated the parent");
  }
  deepStrictEqual(await deal(live), expected[0]);
});

await test("skipped rules discard draws, but a fired rule advances even for an unchanged position", async () => {
  const match = await defineGame<{ last: number }, { wait: void; draw: void }>({
    id: "random-rule-probes",
    setup: () => ({ last: 0 }),
    moves: {
      wait: { apply: ({ state }) => ({ ...state }) },
      draw: { apply: ({ random }) => ({ last: random.next() * UINT32 }) },
    },
    rules: [
      { name: "skip", resolve({ random }) { random.next(); return undefined; } },
      {
        name: "fire-once",
        resolve({ state, move, random }) {
          if (move.type === "wait" && random.next() * UINT32 === ZERO_WORDS[0]) return { ...state };
        },
      },
    ],
  }).create(undefined, { seed: 0 });
  deepStrictEqual(await match.playChecked("Alice", { type: "wait" }), {
    status: "accepted", appliedRules: ["fire-once"],
  });
  deepStrictEqual(match.state, { last: 0 });
  deepStrictEqual(metadata(match), { algorithm: "mulberry32-v1", seed: 0, cursor: MULBERRY_STEP });
  await match.play("Alice", { type: "draw" });
  strictEqual(match.state.last, ZERO_WORDS[1]);
  strictEqual(metadata(match).cursor, (2 * MULBERRY_STEP) >>> 0);
});

await test("merging concurrent branches keeps one branch's position with its own cursor", async () => {
  // One branch draws and one only writes a note. A field-level merge could
  // combine the draw, the note and a cursor that no single branch produced.
  const game = defineGame<{ last: number; note: string | null }, { draw: void; note: void }>({
    id: "merge-pairs",
    setup: () => ({ last: 0, note: null }),
    moves: {
      draw: { apply: ({ state, random }) => ({ ...state, last: random.next() }) },
      note: { apply: ({ state }) => ({ ...state, note: "concurrent" }) },
    },
  });
  for (const seed of [0, 1, 2, 3]) {
    const base = await game.create(undefined, { seed });
    const [drawn, noted] = [base.fork(), base.fork()];
    try {
      await drawn.play("Alice", { type: "draw" });
      await noted.play("Bob", { type: "note" });
      const branches = [drawn, noted].map(match => ({ state: match.state, random: metadata(match) }));
      for (const [target, source] of [[drawn, noted], [noted, drawn]]) {
        target.engine.mergeFrom(source.engine);
        const merged = { state: target.state, random: metadata(target) };
        ok(branches.some(branch => JSON.stringify(branch) === JSON.stringify(merged)), `seed ${seed}: mixed merge`);
      }
      deepStrictEqual(drawn.state, noted.state, "both replicas converge");
    } finally {
      await Promise.all([base, drawn, noted].map(match => match.close()));
    }
  }
});

function gate() {
  let open!: () => void;
  const wait = new Promise<void>(resolve => { open = resolve; });
  return { open, wait };
}

function expectExpired(random: GameRandom | undefined) {
  ok(random, "callback did not receive a random capability");
  throws(() => random.next());
}

await test("failed, rejected and stale moves roll back draws; capabilities expire at callback exit", async () => {
  const entered = gate();
  const resume = gate();
  const expired: GameRandom[] = [];
  const leaks: string[] = [];
  let active: GameRandom | undefined;
  function saveSync(name: string, random: GameRandom) {
    ok(Object.isFrozen(random), "random capabilities must be frozen");
    expired.push(random);
    queueMicrotask(() => {
      try {
        random.next();
        leaks.push(name);
      } catch {
        // The synchronous callback returned before this microtask.
      }
    });
  }
  type Decision = "ok" | "reject" | "fail" | "stale";
  const match = await defineGame<{ last: number }, { roll: Decision }>({
    id: "random-rollback",
    setup(_, { random }) {
      saveSync("setup", random);
      return { last: random.next() };
    },
    moves: {
      roll: { apply({ random }) { saveSync("apply", random); return { last: random.next() }; } },
    },
    rules: [
      { name: "probe", resolve({ random }) { saveSync("resolve", random); random.next(); return undefined; } },
      {
        name: "late",
        async resolve({ random, move, reject }) {
          if (move.payload === "ok") return;
          active = random;
          random.next();
          if (move.payload === "reject") reject("refused after drawing");
          if (move.payload === "fail") throw new Error("failed after drawing");
          entered.open();
          await resume.wait;
          random.next();
          return undefined;
        },
      },
    ],
  }).create(undefined, { seed: 0 });
  const clean = match.fork();
  const initial = match.engine.session.saveToBase64();
  const rejected = await match.playChecked("Alice", { type: "roll", payload: "reject" });
  ok(rejected.status === "rejected" && rejected.code === "ILLEGAL_MOVE" && rejected.message === "refused after drawing");
  expectExpired(active);
  const failure = await match.playChecked("Alice", { type: "roll", payload: "fail" });
  ok(failure.status === "failed" && !failure.stateMayHaveChanged && /failed after drawing/.test(failure.message));
  expectExpired(active);
  strictEqual(match.engine.session.saveToBase64(), initial);

  const pending = match.playChecked("Alice", { type: "roll", payload: "stale" });
  let hostWrite: string;
  try {
    ok(await Promise.race([entered.wait.then(() => true), pending.then(() => false)]), "late rule never started");
    for (const random of expired) {
      expectExpired(random);
      throws(() => random.int(1));
      throws(() => random.shuffle([]));
    }
    deepStrictEqual(leaks, [], "a synchronous capability survived into a microtask");
    strictEqual(match.engine.session.saveToBase64(), initial, "staged draws leaked into the live document");
    await match.engine.dispatch("game:setState", { key: "hostNote", value: "intervening write" });
    hostWrite = match.engine.session.saveToBase64();
  } finally {
    resume.open();
    await pending;
  }
  const stale = await pending;
  ok(stale.status === "rejected" && stale.code === "STALE_POSITION");
  expectExpired(active);
  strictEqual(match.engine.session.saveToBase64(), hostWrite);
  deepStrictEqual(metadata(match), metadata(clean));
  const move = { type: "roll", payload: "ok" } as const;
  deepStrictEqual(await match.playChecked("Alice", move), await clean.playChecked("Alice", move));
  strictEqual(match.state.last * UINT32, ZERO_WORDS[1]);
  deepStrictEqual(match.state, clean.state);
  deepStrictEqual(metadata(match), metadata(clean));
});

await test("restore and resume reject absent or corrupt random metadata before installing", async () => {
  const game = defineGame(deckDefinition);
  const live = await game.create(undefined, { seed: 0 });
  const saved = live.snapshot();
  const { cursor: _, ...random } = metadata(live);
  const storage = new MemoryAdapter();
  let installs = 0;
  const loader = defineGame({ ...deckDefinition, install() { installs++; } });
  async function reject(name: string, error: RegExp, key: string, value: unknown) {
    // A raw Engine can store values that the match's own actions refuse to write.
    const raw = new Engine({
      localActions: { "test:write": (engine) => engine.session.change("test:write", doc => { doc[key] = value; }) },
    }).restore(saved.engine);
    await raw.dispatch("test:write");
    await raw.useStorage(storage).persist(name);
    throws(() => loader.restore({ ...saved, engine: raw.snapshot() }), error, name);
    await rejects(loader.resume(storage, name), error, name);
  }
  for (const [name, value] of [
    ["missing", undefined],
    ["algorithm", { ...random, algorithm: "unknown" }],
    ["seed", { ...random, seed: UINT32 }],
  ] as const) {
    const tag = { id: game.id, version: game.version, ...(value === undefined ? {} : { random: value }) };
    await reject(name, /random state/, "gameDefinition", tag);
  }
  const { position } = JSON.parse(String(live.engine.session.state.game));
  for (const cursor of [-1, 0.5, UINT32, "0"]) {
    await reject(`cursor ${cursor}`, /random cursor/, "game", new ImmutableString(JSON.stringify({ cursor, position })));
  }
  for (const stored of ["{", JSON.stringify({ cursor: 0 }), JSON.stringify({ cursor: 0, position, extra: 1 })]) {
    await reject(stored, /valid position/, "game", new ImmutableString(stored));
  }
  await reject("text", /valid position/, "game", JSON.stringify({ cursor: 0, position }));
  strictEqual(installs, 0, "invalid saves ran install");
});

console.log(`\n${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);

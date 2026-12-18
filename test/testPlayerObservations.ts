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

import { defineGame } from "../core/index.js";
import type { GameMove, PlayerObservation } from "../core/index.js";
import { MemoryAdapter } from "../core/storage/MemoryAdapter.js";
import { sealedBids as definition, observations, type Moves, type View } from "./fixtures/sealedBids.js";

let passed = 0;
let failed = 0;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function expectError(fn: () => unknown, pattern: RegExp): void {
  try {
    fn();
  } catch (err) {
    if (err instanceof Error && pattern.test(err.message)) return;
    throw err;
  }
  throw new Error(`Expected an error matching ${pattern}`);
}

async function test(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`✓ ${name}`);
  } catch (err) {
    failed++;
    console.error(`✗ ${name}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

await test("private hands, deck order and sealed decisions do not affect the other player's observation", async () => {
  const game = defineGame(definition);
  const low = await game.create({ opponent: 1 });
  const high = await game.create({ opponent: 9 });
  const alice: PlayerObservation<View, Moves> = low.observe("Alice");
  assert(alice.status.phase === "playing" && alice.status.activePlayers.join() === "Alice,Bob",
    "simultaneous actors should both be visible");
  assert(alice.view.hand.join() === "2,7" && alice.view.bid === null, "Alice saw the wrong hand");
  assert(alice.legalMoves.length === 3 && alice.legalMoves[2].type === "pass", "incorrect legal bids");
  assert(JSON.stringify(alice) === JSON.stringify(high.observe("Alice")), "opponent's hand changed the menu");
  assert(low.observe("Bob").view.hand[0] === 1 && high.observe("Bob").view.hand[0] === 9,
    "changing seats did not change the visible hand");
  for (const match of [low, high]) {
    await match.play("Bob", match.observe("Bob").legalMoves[0]);
    const bob = match.observe("Bob");
    assert(bob.view.bid === bob.view.hand[0] && bob.legalMoves.length === 0, "waiting player can still bid");
  }
  const publicData = low.observe("Alice");
  assert(JSON.stringify(publicData) === JSON.stringify(high.observe("Alice")), "history or sealed bid leaked");
  assert(Object.keys(publicData).sort().join() === "legalMoves,player,status,view", "unexpected host data");
  assert(!("debug" in publicData.status) && !("note" in publicData.legalMoves[0]),
    "status or move metadata crossed the projection boundary");
});

await test("private turns keep the schedule on the host, including during menu construction and replay", async () => {
  const game = defineGame({
    ...definition,
    observations: {
      ...observations,
      privateTurns: true,
      legalMoves(context) {
        const { status, player } = context;
        assert(status.phase === "playing" && status.activePlayers.join() === player, "menu saw another actor");
        return observations.legalMoves(context);
      },
    },
  });
  const match = await game.create({ opponent: 1 }, { seed: 42, record: true });
  try {
    const status = match.status();
    assert(status.phase === "playing" && status.activePlayers.join() === "Alice,Bob", "host lost a turn");
    const alice = match.forPlayer("Alice");
    const before = JSON.stringify(alice.observe());
    await match.play("Bob", match.observe("Bob").legalMoves[0]);
    assert(JSON.stringify(alice.observe()) === before, "a private bid disclosed a change of eligibility");
    const waiting = match.observe("Bob").status;
    assert(waiting.phase === "playing" && waiting.activePlayers.length === 0, "waiting player saw actor");
    await alice.play(alice.observe().legalMoves[0]);
    const replay = await game.replay(match.exportRecord());
    try {
      assert(replay.status().phase === "finished", "private schedule did not replay");
      assert(JSON.stringify(replay.observe("Alice").status) === JSON.stringify(replay.status()), "hidden result");
    } finally { await replay.close(); }
  } finally { await match.close(); }
});

await test("observations are frozen reads and never invoke validation, moves or rules", async () => {
  let validations = 0;
  const match = await defineGame({
    ...definition,
    moves: { ...definition.moves, bid: {
      ...definition.moves.bid, validate: async () => { validations++; return false; },
    } },
  }).create({ opponent: 4 });
  const before = match.engine.session.saveToBase64();
  const history = match.engine.history.length;
  const events: string[] = [];
  match.engine.on("*", event => events.push(event.type));
  const observation = match.observe("Alice");
  const move = observation.legalMoves[0];
  assert(move.type === "bid" && Object.isFrozen(move.payload) && Object.isFrozen(observation.view.hand),
    "nested game data must be read-only");
  assert(Object.isFrozen(observation) && Object.isFrozen(observation.status) && Object.isFrozen(observation.legalMoves),
    "the observation must be immutable");
  assert(observation.view.hand !== match.observe("Alice").view.hand, "observations must be detached");
  const validationsBeforePlay = validations;
  assert(!events.length && validationsBeforePlay === 0, "observation triggered dispatch or validation");
  const result = await match.playChecked("Alice", move);
  assert(result.status === "rejected" && validations === 1, "the current menu bypassed validation");
  assert(match.engine.session.saveToBase64() === before && match.engine.history.length === history,
    "reading or refusing an action changed the position");
});

await test("a seat reuses its projection for checks without exposing revision identity", async () => {
  const reads = { roster: 0, status: 0, view: 0, menu: 0 };
  const game = defineGame({
    ...definition,
    observations: {
      privateTurns: true,
      players(state) { reads.roster++; return observations.players(state); },
      status(state) { reads.status++; return observations.status(state); },
      view(context) { reads.view++; return observations.view(context); },
      legalMoves(context) { reads.menu++; return observations.legalMoves(context); },
    },
  });
  const live = await game.create({ opponent: 4 }, { seed: 42 });
  const branch = live.fork();
  try {
    const alice = live.forPlayer("Alice");
    const first = alice.observe();
    const checkDetached = () => {
      const next = alice.observe();
      assert(JSON.stringify(next) === JSON.stringify(first), "a hidden bid changed Alice's menu");
      const a = first.legalMoves[0], b = next.legalMoves[0];
      assert(first.view.hand !== next.view.hand && Object.isFrozen(next.view.hand) &&
        first.status.phase === "playing" && next.status.phase === "playing" &&
        first.status.activePlayers !== next.status.activePlayers && Object.isFrozen(next.status.activePlayers) &&
        a.type === "bid" && b.type === "bid" && a.payload !== b.payload && Object.isFrozen(b.payload),
        "shared or mutable data exposed the revision");
    };
    checkDetached();
    live.status();
    const denied = await alice.play({ type: "bid", payload: { card: 4, slot: 0 } });
    assert(denied.status === "rejected" && Object.values(reads).every(n => n === 1),
      "binding, reading or checking another command rebuilt the projection");
    const bob = live.forPlayer("Bob");
    const old = bob.observe().legalMoves[0];
    await branch.play("Bob", old);
    assert(bob.observe().legalMoves.length === 2, "fork changed the parent's menu");
    live.engine.mergeFrom(branch.engine);
    checkDetached();
    assert(!bob.observe().legalMoves.length && (await bob.play(old)).status === "rejected",
      "a pre-merge menu survived the merge");
    live.compact();
    checkDetached();
    assert((await alice.play(first.legalMoves[0])).status === "accepted" && live.status().phase === "finished",
      "compaction changed the live menu or left a stale status");
  } finally {
    await Promise.all([live.close(), branch.close()]);
  }
});

await test("a replacement during publication wins over the position and menu from the move", async () => {
  const live = await defineGame(definition).create({ opponent: 4 }, { seed: 7, record: true });
  try {
    const alice = live.forPlayer("Alice");
    const old = alice.observe().legalMoves[0];
    const next = { ...live.state, hands: { Alice: [8], Bob: [4] } };
    let replacement: Promise<unknown> | undefined;
    const replace = () => {
      live.engine.off("state:updated", replace);
      replacement = live.engine.dispatch("game:setPosition", { value: next, cursor: 0 });
    };
    live.engine.on("state:updated", replace);
    await live.play("Bob", { type: "pass" });
    assert(replacement, "missing reentrant write");
    await replacement;
    assert(alice.observe().view.hand[0] === 8 && (await alice.play(old)).status === "rejected",
      "the outer commit cached its own position over the host replacement");
    expectError(() => live.exportRecord(), /invalidated/);
  } finally { await live.close(); }
});

await test("a pending scoring rule cannot expose a partial turn or a premature result", async () => {
  let entered!: () => void;
  let release!: () => void;
  const scoring = new Promise<void>(resolve => { entered = resolve; });
  const finish = new Promise<void>(resolve => { release = resolve; });
  const match = await defineGame({
    ...definition,
    rules: [{
      name: "delayed-score",
      async resolve({ state }) {
        if (state.winners || Object.keys(state.bids).length !== 2) return;
        entered();
        await finish;
        return { ...state, winners: ["Alice"] };
      },
    }],
  }).create({ opponent: 3 });
  await match.play("Bob", { type: "pass" });
  const before = match.observe("Alice");
  const pending = match.play("Alice", before.legalMoves[0]);
  await scoring;
  const during = match.observe("Alice");
  release();
  await pending;
  assert(JSON.stringify(during) === JSON.stringify(before), "an uncommitted bid changed the observation");
  const after = match.observe("Alice");
  assert(after.status.phase === "finished" && after.view.bid === 2 && !after.legalMoves.length,
    "the score, final bid and empty menu were not published together");
});

await test("play checks the current player's full command even through low-level dispatch", async () => {
  const match = await defineGame(definition).create({ opponent: 5 });
  const choices = match.observe("Alice").legalMoves;
  const before = match.engine.session.saveToBase64();
  const forged = await match.playChecked("Alice", { type: "bid", payload: { card: 5, slot: 0 } });
  assert(forged.status === "rejected" && forged.code === "ILLEGAL_MOVE", "unlisted bid accepted");
  const direct = await match.engine.dispatchChecked("game:play", {
    player: "Alice", move: { type: "bid", payload: { card: 7, slot: 1, extra: true } },
  });
  assert(!direct.ok && match.engine.session.saveToBase64() === before, "extra fields bypassed the menu");
  await match.play("Alice", { type: "bid", payload: { slot: 1, card: 7 } });
  const repeated = await match.playChecked("Alice", choices[0]);
  assert(repeated.status === "rejected" && repeated.code === "ILLEGAL_MOVE", "stale choice accepted");
  await match.play("Bob", { type: "pass" });
  for (const player of ["Alice", "Bob"]) {
    const end = match.observe(player);
    assert(end.status.phase === "finished" && end.status.winners.join() === "Alice", "missing settled winner");
    assert(!end.legalMoves.length && !("debug" in end.status), "finished game exposed actions or metadata");
    const result = await match.playChecked(player, { type: "pass" });
    assert(result.status === "rejected", "move after game end accepted");
  }
});

await test("unknown seats and missing or invalid projections never fall back to host state", async () => {
  const options = { opponent: 4 };
  const plain = await defineGame({ ...definition, observations: undefined }).create(options);
  // @ts-expect-error this definition has no player views
  expectError(() => plain.observe("Alice"), /does not define/);
  // @ts-expect-error this definition has no player sessions
  expectError(() => plain.forPlayer("Alice"), /does not define/);
  await plain.play("Alice", { type: "pass" });
  const match = await defineGame(definition).create(options);
  for (const player of ["", "  ", "unknown", "constructor", "__proto__"]) {
    expectError(() => match.observe(player), /Unknown player/);
    expectError(() => match.forPlayer(player), /Unknown player/);
    const result = await match.playChecked(player, { type: "pass" });
    assert(result.status === "rejected" && result.code === "INVALID_PLAYER", "unseated player was accepted");
  }
  const invalid = [
    { players: () => ["Alice", "Alice"] },
    { status: () => ({ phase: "playing" as const, activePlayers: ["Eve"] }) },
    { view: () => ({ hand: [Infinity], bid: null }) },
    { legalMoves: () => [{ type: "game:setState" } as unknown as GameMove<Moves>] },
  ];
  for (const change of invalid) {
    const broken = await defineGame({ ...definition, observations: { ...observations, ...change } }).create(options);
    expectError(() => broken.observe("Alice"), /player IDs|finite numbers|declared move/);
    expectError(() => broken.forPlayer("Alice"), /player IDs|finite numbers|declared move/);
    const outcome = await broken.playChecked("Alice", { type: "pass" });
    assert(outcome.status === "failed" && !outcome.stateMayHaveChanged, "bad projection permitted a move");
  }
});

await test("a player session binds reads and decisions to one seat even when methods are borrowed", async () => {
  const match = await defineGame(definition).create({ opponent: 5 });
  const history = match.engine.history.length;
  const alice = match.forPlayer("Alice");
  const bob = match.forPlayer("Bob");
  assert(Object.isFrozen(alice) && Reflect.ownKeys(alice).sort().join() === "observe,play,player",
    "session exposed host capabilities or a mutable identity");
  const { observe, play } = alice;
  const initial = observe.call(bob);
  assert(alice.player === "Alice" && initial.player === "Alice" && initial.view.hand.join() === "2,7",
    "changing the receiver switched seats");
  const spoofed = { ...initial.legalMoves[0], player: "Bob" };
  const unknown = { type: "game:setState" } as unknown as GameMove<Moves>;
  for (const move of [bob.observe().legalMoves[0], spoofed, unknown]) {
    const outcome = await play.call(bob, move);
    assert(outcome.status === "rejected" && outcome.code === "ILLEGAL_MOVE",
      "session accepted another seat's command or distinguished unknown moves");
  }
  const first = await play.call(bob, initial.legalMoves[1]);
  assert(first.status === "accepted" && match.engine.history.length === history + 1 &&
    match.engine.history[history].payload.player === "Alice", "session did not record exactly one Alice decision");
  assert(observe().view.bid === 7 && !observe().legalMoves.length && bob.observe().view.bid === null,
    "sessions did not reflect the committed bid privately");
  const repeat = await play(initial.legalMoves[0]);
  assert(repeat.status === "rejected" && repeat.code === "ILLEGAL_MOVE", "previous menu remained playable");
  const last = await bob.play(bob.observe().legalMoves[0]);
  assert(last.status === "accepted" && Object.isFrozen(last) && Reflect.ownKeys(last).join() === "status",
    "the successful result exposed scoring details");
  const end = observe();
  assert(end.status.phase === "finished" && end.status.winners.join() === "Alice" && !end.legalMoves.length,
    "session missed the other player's move or the settled result");
});

await test("sessions strip private rule rejections and errors while the host retains diagnostics", async () => {
  const match = await defineGame({
    ...definition,
    rules: [{
      name: "check-deck",
      async resolve({ state, move, reject }) {
        if (move.type !== "bid") return undefined;
        if (move.payload.slot === 0) reject(state.deck[0]);
        throw new Error(state.deck[0]);
      },
    }],
  }).create({ opponent: 9 });
  const alice = match.forPlayer("Alice");
  const [low, high] = alice.observe().legalMoves;
  const before = match.engine.session.saveToBase64();
  const refused = await match.playChecked("Alice", low);
  const failed = await match.playChecked("Alice", high);
  assert(refused.status === "rejected" && failed.status === "failed" &&
    refused.message === "secret-9" && failed.message === "secret-9", "host lost the rule diagnostics");
  const rejection = await alice.play(low);
  const failure = await alice.play(high);
  assert(rejection.status === "rejected" && rejection.code === "ILLEGAL_MOVE" &&
    Reflect.ownKeys(rejection).length === 2, "the session disclosed the rejection reason");
  assert(failure.status === "failed" && Reflect.ownKeys(failure).join() === "status",
    "the session disclosed a host error");
  assert(match.engine.session.saveToBase64() === before, "a failed or rejected bid changed the document");
});

await test("removing a seat denies an existing session both reads and submissions", async () => {
  const match = await defineGame({
    ...definition,
    observations: {
      ...observations,
      players: state => Object.keys(state.hands).filter(id => !Object.hasOwn(state.bids, id)),
    },
  }).create({ opponent: 4 });
  const bob = match.forPlayer("Bob");
  const bid = bob.observe().legalMoves[0];
  await match.play("Bob", { type: "pass" });
  expectError(() => match.forPlayer("Bob"), /Unknown player/);
  expectError(bob.observe, /^Player observation unavailable\.$/);
  for (const move of [bid, { type: "other" } as unknown as GameMove<Moves>]) {
    const result = await bob.play(move);
    assert(result.status === "rejected" && result.code === "INVALID_PLAYER", "former seat retained access");
  }
  assert(match.state.bids.Bob === 0 && match.forPlayer("Alice").observe().legalMoves.length === 3,
    "removing Bob interfered with Alice's turn");
});

await test("a broken projection cannot expose a host exception or a cached view to a session", async () => {
  const match = await defineGame({
    ...definition,
    observations: {
      ...observations,
      view(context) {
        if (context.state.bids.Bob !== undefined) throw new Error(context.state.deck[0]);
        return observations.view(context);
      },
    },
  }).create({ opponent: 6 });
  const alice = match.forPlayer("Alice");
  await match.play("Bob", { type: "pass" });
  expectError(() => match.observe("Alice"), /^secret-6$/);
  expectError(alice.observe, /^Player observation unavailable\.$/);
  const outcome = await alice.play({ type: "pass" });
  assert(outcome.status === "failed" && !("message" in outcome) && match.state.bids.Alice === undefined,
    "broken projection disclosed diagnostics or allowed a move");
});

await test("sessions share the host's busy and stale-position checks", async () => {
  let entered!: () => void;
  let release!: () => void;
  const validating = new Promise<void>(resolve => { entered = resolve; });
  const resume = new Promise<void>(resolve => { release = resolve; });
  const match = await defineGame({
    ...definition,
    moves: { ...definition.moves, bid: {
      ...definition.moves.bid,
      async validate() { entered(); await resume; return true; },
    } },
  }).create({ opponent: 4 });
  const alice = match.forPlayer("Alice");
  const bob = match.forPlayer("Bob");
  const original = alice.observe().legalMoves[0];
  const pending = alice.play(original);
  await validating;
  const busy = await bob.play({ type: "pass" });
  assert(busy.status === "rejected" && busy.code === "BUSY" && alice.observe().view.bid === null,
    "another seat bypassed an in-flight move or saw a partial bid");
  await match.engine.dispatch("game:setPosition", { value: { ...match.state, hands: { Alice: [8], Bob: [4] } } });
  release();
  const stale = await pending;
  assert(stale.status === "rejected" && stale.code === "STALE_POSITION" && alice.observe().view.hand[0] === 8,
    "a stale bid overwrote the new hand");
  const retry = await alice.play(original);
  assert(retry.status === "rejected" && retry.code === "ILLEGAL_MOVE", "session reused a stale move list");
});

await test("existing sessions follow a replaced document, including a change of roster and legal hand", async () => {
  const game = defineGame(definition);
  const live = await game.create({ opponent: 1, third: 3 }, { seed: 7 });
  const other = await game.create({ opponent: 9 }, { seed: 7 });
  try {
    const bob = live.forPlayer("Bob");
    const cy = live.forPlayer("Cy");
    const oldBid = bob.observe().legalMoves[0];
    const saved = live.snapshot();
    await other.play("Alice", { type: "pass" });
    live.engine.restore(other.snapshot().engine);
    const status = live.status();
    assert(status.phase === "playing" && status.activePlayers.join() === "Bob", "stale active players");
    expectError(() => cy.observe(), /unavailable/);
    assert(bob.observe().view.hand[0] === 9, "loaded the wrong hand");
    const stale = await bob.play(oldBid);
    assert(stale.status === "rejected" && stale.code === "ILLEGAL_MOVE", "accepted the prior document's bid");
    const accepted = await bob.play(bob.observe().legalMoves[0]);
    assert(accepted.status === "accepted" && live.status().phase === "finished", "new bid did not settle");
    live.engine.restore(saved.engine);
    assert(cy.observe().legalMoves.length === 2 && bob.observe().view.hand[0] === 1, "old roster was not restored");
  } finally {
    await live.close();
    await other.close();
  }
});

await test("reconstruction preserves projections, decision order, independent play and draws", async () => {
  const callbacks = { ...observations };
  const game = defineGame({ ...definition, observations: callbacks });
  const match = await game.create({ opponent: 7 });
  await match.play("Bob", match.observe("Bob").legalMoves[0]);
  const storage = new MemoryAdapter();
  await match.persist(storage);
  const alice = match.forPlayer("Alice");
  const expected = JSON.stringify(alice.observe());
  callbacks.view = () => { throw new Error("late edit"); };
  const resumed = await defineGame(definition).resume(storage);
  assert(resumed, "missing stored position");
  for (const copy of [match.fork(), game.restore(match.snapshot()), resumed]) {
    const seat = copy.forPlayer("Alice");
    const observation = seat.observe();
    assert(JSON.stringify(observation) === expected, "reconstruction changed the player's choices");
    const result = await seat.play(observation.legalMoves[1]);
    const { status } = copy.forPlayer("Bob").observe();
    assert(result.status === "accepted" && status.phase === "finished" && status.winners.length === 0,
      "reconstructed sessions did not complete the draw");
  }
  assert(JSON.stringify(alice.observe()) === expected, "a reconstructed session changed the parent");
});

console.log(`\n${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);

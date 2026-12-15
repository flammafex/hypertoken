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

import { deepStrictEqual, ok, rejects, strictEqual, throws } from "node:assert/strict";
import {
  defineGame, GameReplayDivergenceError, simulateBatch, simulateMatch,
  type GameRecord, type GameReplayComponent,
} from "../core/index.js";
import { sealedBids, type Moves } from "./fixtures/sealedBids.js";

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

const auction = defineGame(sealedBids);
const options = { opponent: 6, third: 7 };
const config = { seed: 42, record: true } as const;
const seats = ["Alice", "Bob", "Cy"];

async function capture() {
  const live = await auction.create(options, config);
  function position() {
    return { state: live.state, status: live.status(), observations: seats.map(player => live.forPlayer(player).observe()) };
  }
  const positions = [position()];
  for (const player of seats) {
    await live.play(player, live.observe(player).legalMoves[player === "Alice" ? 1 : 0]);
    positions.push(position());
  }
  return { positions, record: live.exportRecord() };
}

function prefix(record: GameRecord<Moves>, count: number) {
  return { ...record, decisions: record.decisions.slice(0, count) };
}

function divergence(index: number | null, component: GameReplayComponent) {
  return (error: unknown) => error instanceof GameReplayDivergenceError &&
    error.decisionIndex === index && error.component === component;
}

await test("every boundary reproduces live state, public status, private views, menus and rule evidence", async () => {
  const { positions, record } = await capture();
  const input = JSON.parse(JSON.stringify(record));
  const opening = auction.debugReplay(input);
  input.options.opponent = 99;
  input.decisions[0].move.payload.card = 100;
  input.decisions.pop();
  const debug = await opening;
  ok(Object.isFrozen(debug) && !("engine" in debug) && !("play" in debug));
  strictEqual(debug.length, 3);
  strictEqual(await debug.stepBack(), false);
  for (const [index, position] of positions.entries()) {
    strictEqual(debug.index, index);
    deepStrictEqual(debug.state, position.state);
    deepStrictEqual(debug.status(), position.status);
    deepStrictEqual(seats.map(player => debug.observe(player)), position.observations);
    deepStrictEqual(debug.previousDecision, record.decisions[index - 1] ?? null);
    deepStrictEqual(debug.nextDecision, record.decisions[index] ?? null);
    deepStrictEqual(debug.checkpoint, record.decisions[index - 1]?.after ?? record.initial);
    const fork = debug.fork();
    deepStrictEqual(fork.exportRecord(), prefix(record, index));
    await fork.engine.shutdown();
    strictEqual(await debug.stepForward(), index < debug.length);
  }
  deepStrictEqual(debug.previousDecision?.appliedRules, ["score"]);
  const end = debug.state;
  ok(Object.isFrozen(end.hands.Alice) && Object.isFrozen(debug.previousDecision?.appliedRules));
  // @ts-expect-error the debugger exposes a deeply frozen position
  throws(() => end.hands.Alice.push(11));
  throws(() => debug.observe("stranger"), /Unknown player/);
  strictEqual(await debug.stepBack(), true);
  deepStrictEqual(end.winners, []);
  strictEqual(debug.state.winners, null);
  deepStrictEqual(debug.observe("Cy").view, { hand: [7], bid: null });
  await debug.seek(0);
  ok(Object.isFrozen(debug.nextDecision?.move.payload));
  await debug.seek(debug.length);
  deepStrictEqual(debug.state, end);
  await debug.close();
});

await test("a recorded batch draw can branch into a win without changing the source or a sibling", async () => {
  const batch = await simulateBatch(auction, options, {
    ...config, count: 1, maxDecisions: 3,
    createAgents: () => ({ Alice: () => 1, Bob: () => 0, Cy: () => 0 }),
  });
  const { record } = batch.cases[0];
  ok(record);
  strictEqual(batch.summary.draws, 1);
  const debug = await auction.debugReplay(record);
  await debug.seek(2);
  const alternative = debug.fork();
  const sibling = debug.fork();
  const result = await simulateMatch(alternative, { maxDecisions: 1, agents: { Cy: () => 1 } });
  deepStrictEqual(result, { status: "finished", winners: ["Alice"], decisionCount: 1 });
  deepStrictEqual(alternative.exportRecord().decisions.slice(0, 2), record.decisions.slice(0, 2));
  deepStrictEqual((await auction.replay(alternative.exportRecord())).state, alternative.state);
  deepStrictEqual(debug.status(), { phase: "playing", activePlayers: ["Cy"] });
  deepStrictEqual(sibling.exportRecord(), prefix(record, 2));
  await debug.stepForward();
  deepStrictEqual(debug.status(), { phase: "finished", winners: [] });
  await debug.close();
  await sibling.play("Cy", sibling.observe("Cy").legalMoves[0]);
  deepStrictEqual(sibling.exportRecord(), record);
});

await test("forward play is incremental; exact rewinds retain no-ops and the next draw across history checkpoints", async () => {
  let setups = 0;
  let moves = 0;
  let open = 0;
  const dice = defineGame<{ rolls: number[] }, { roll: void; wait: void }>({
    id: "debug-dice",
    setup(_, { random }) { setups++; return { rolls: [random.int(6)] }; },
    moves: {
      roll: { apply({ state, random }) { moves++; return { rolls: [...state.rolls, random.int(6)] }; } },
      wait: { apply({ state }) { moves++; return state; } },
    },
    install(engine) {
      open++;
      engine.on("engine:shutdown", () => { open--; });
    },
  });
  const live = await dice.create(undefined, config);
  const positions = [live.state];
  for (let i = 0; i < 54; i++) {
    await live.play("Ada", { type: i === 50 ? "wait" : "roll" });
    positions.push(live.state);
  }
  const record = live.exportRecord();
  await live.engine.shutdown();
  setups = moves = 0;
  const debug = await dice.debugReplay(record);
  strictEqual(moves, 0, "opening ran the suffix");
  // @ts-expect-error no status without observations
  throws(() => debug.status(), /does not define/);
  // @ts-expect-error no player views without observations
  throws(() => debug.observe("Ada"), /does not define/);
  await debug.seek(50);
  const checkpoint = debug.checkpoint;
  await debug.stepForward();
  strictEqual(debug.index, 51);
  deepStrictEqual(debug.checkpoint, checkpoint);
  await debug.seek(54);
  deepStrictEqual([setups, moves], [1, 54], "forward stepping replayed a verified decision");
  for (const index of [53, 49, 51, 1, 0, 50]) {
    await debug.seek(index);
    deepStrictEqual(debug.state, positions[index]);
    strictEqual(open, 1);
  }
  const branch = debug.fork();
  await debug.close();
  await debug.close();
  strictEqual(open, 1);
  throws(() => debug.fork(), /closed/);
  await rejects(debug.stepForward(), /closed/);
  for (const { player, move } of record.decisions.slice(50)) await branch.play(player, move);
  deepStrictEqual(branch.state, positions[54]);
  deepStrictEqual(branch.exportRecord(), record);
  await branch.engine.shutdown();
  strictEqual(open, 0);
});

await test("malformed suffixes fail before setup, setup drift fails on open, and empty records have one boundary", async () => {
  const { record } = await capture();
  let setups = 0;
  const game = defineGame({
    ...sealedBids,
    setup(input: typeof options, context) { setups++; return sealedBids.setup(input, context); },
  });
  await rejects(game.debugReplay({ ...record, version: 1 }), /Unsupported/);
  await rejects(game.debugReplay({ ...record, gameId: "other" }), /Incompatible/);
  await rejects(game.debugReplay({ ...record, decisions: [...record.decisions, null] }), /decision 3/);
  strictEqual(setups, 0);
  await rejects(game.debugReplay({ ...record, options: { ...options, third: 2 } }), divergence(null, "position"));
  const debug = await game.debugReplay(prefix(record, 0));
  strictEqual(debug.length, 0);
  strictEqual(debug.previousDecision, null);
  strictEqual(debug.nextDecision, null);
  strictEqual(await debug.stepForward(), false);
  strictEqual(await debug.stepBack(), false);
  strictEqual(await debug.seek(0), false);
  for (const target of [-1, 1, 0.1, NaN, Infinity]) await rejects(debug.seek(target), RangeError);
  deepStrictEqual(debug.checkpoint, record.initial);
  strictEqual(setups, 2);
  await debug.close();
});

await test("the first divergent decision stops a seek at its verified, still-playable prefix", async () => {
  const { positions, record } = await capture();
  const players: string[] = [];
  const game = defineGame({
    ...sealedBids,
    moves: {
      ...sealedBids.moves,
      bid: { apply(context, payload) {
        players.push(context.player);
        return sealedBids.moves.bid.apply(context, payload);
      } },
    },
  });
  for (const component of ["position", "random", "observations", "rules"] as const) {
    const edited = JSON.parse(JSON.stringify(record));
    const second = edited.decisions[1];
    if (component === "rules") second.appliedRules.push("unexpected");
    else if (component === "random") second.after.cursor++;
    else second.after[component] = "0000000000000000";
    players.length = 0;
    const debug = await game.debugReplay(edited);
    await rejects(debug.seek(3), divergence(1, component));
    strictEqual(debug.index, 1);
    deepStrictEqual(debug.state, positions[1].state);
    deepStrictEqual(debug.observe("Bob"), positions[1].observations[1]);
    deepStrictEqual(debug.nextDecision, second);
    strictEqual(players.filter(player => player === "Bob").length, 1);
    ok(!players.includes("Cy"), "a decision beyond the first mismatch was applied");
    const branch = debug.fork();
    deepStrictEqual(branch.exportRecord(), prefix(record, 1));
    await branch.play("Bob", branch.observe("Bob").legalMoves[0]);
    deepStrictEqual(branch.exportRecord(), prefix(record, 2));
    await debug.close();
  }
});

await test("rejected and failed decisions share full replay diagnostics without advancing the debugger", async () => {
  const { record } = await capture();
  const game = defineGame({
    ...sealedBids,
    moves: {
      ...sealedBids.moves,
      bid: { apply(context, payload) {
        if (context.player === "Bob") throw new Error("bid unavailable");
        return sealedBids.moves.bid.apply(context, payload);
      } },
    },
  });
  const illegal = JSON.parse(JSON.stringify(record));
  illegal.decisions[1].player = "Alice";
  const cases = [
    [illegal, /decision 1 rejected.*ILLEGAL_MOVE/],
    [record, /decision 1 failed.*bid unavailable/],
  ] as const;
  for (const [input, expected] of cases) {
    await rejects(game.replay(input), expected);
    const debug = await game.debugReplay(input);
    await rejects(debug.seek(3), expected);
    strictEqual(debug.index, 1);
    deepStrictEqual(debug.fork().exportRecord(), prefix(record, 1));
    await debug.stepBack();
    strictEqual(debug.index, 0);
    await debug.close();
  }
});

await test("a post-commit host write cannot be inspected or forked as a verified decision", async () => {
  const { record, positions } = await capture();
  const game = defineGame({
    ...sealedBids,
    install(engine) {
      engine.on("engine:action", ({ payload }) => {
        if (payload.payload.type === "game:play") {
          return engine.dispatch("game:setState", { key: "hostNote", value: true });
        }
      });
    },
  });
  const debug = await game.debugReplay(record);
  await rejects(debug.stepForward(), /decision 0 failed.*invalidated/);
  strictEqual(debug.index, 0);
  deepStrictEqual(debug.state, positions[0].state);
  const branch = debug.fork();
  deepStrictEqual(branch.exportRecord(), prefix(record, 0));
  strictEqual(branch.engine.session.state.hostNote, undefined);
  await debug.close();
});

await test("if a prefix stops reproducing, a failed rewind preserves the old match and failed recovery closes it", async () => {
  const { record, positions } = await capture();
  let drift = false;
  const game = defineGame({
    ...sealedBids,
    setup(input: typeof options, context) {
      return sealedBids.setup(drift ? { ...input, opponent: 99 } : input, context);
    },
  });
  const edited = JSON.parse(JSON.stringify(record));
  edited.decisions[1].after.cursor++;
  const debug = await game.debugReplay(edited);
  await debug.stepForward();
  drift = true;
  await rejects(debug.stepBack(), divergence(null, "position"));
  strictEqual(debug.index, 1);
  deepStrictEqual(debug.state, positions[1].state);
  await rejects(debug.stepForward(), error => error instanceof AggregateError &&
    divergence(1, "random")(error.cause) && divergence(null, "position")(error.errors[1]));
  throws(() => debug.state, /closed/);
  throws(() => debug.fork(), /closed/);
  await debug.close();
});

await test("an asynchronous step locks navigation and hides unsettled positions until verification", async () => {
  const { record } = await capture();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const game = defineGame({
    ...sealedBids,
    moves: {
      ...sealedBids.moves,
      bid: { async apply(context, payload) { await gate; return sealedBids.moves.bid.apply(context, payload); } },
    },
  });
  const debug = await game.debugReplay(record);
  const pending = debug.stepForward();
  try {
    await rejects(debug.seek(2), /busy/);
    await rejects(debug.stepBack(), /busy/);
    await rejects(debug.close(), /busy/);
    throws(() => debug.state, /busy/);
    throws(() => debug.observe("Alice"), /busy/);
    throws(() => debug.status(), /busy/);
    throws(() => debug.fork(), /busy/);
  } finally {
    release();
    await pending;
  }
  strictEqual(debug.index, 1);
  deepStrictEqual(debug.state.bids, { Alice: 7 });
  await debug.close();
});

console.log(`\n${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);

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

import { deepStrictEqual, notDeepStrictEqual, ok, rejects, strictEqual, throws } from "node:assert/strict";
import { defineGame, simulateMatch, type GameRandom, type SimulationAgent } from "../core/index.js";
import { RuleEngine } from "../engine/RuleEngine.js";
import { observations, sealedBids, type Moves, type View } from "./fixtures/sealedBids.js";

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
const recorded = { seed: 42, record: true } as const;

await test("agents see only their own seat and produce the same record as direct checked play", async () => {
  const host = await auction.create({ opponent: 4, third: 9 }, recorded);
  const initial = host.exportRecord();
  const trial = host.fork();
  const direct = host.fork();
  const seen: string[] = [];
  const choose: SimulationAgent<View, Moves> = async function (this: void, seat, random) {
    strictEqual(this, undefined, "agent table leaked through the receiver");
    strictEqual(arguments.length, 2);
    deepStrictEqual(seat, direct.forPlayer(seat.player).observe());
    deepStrictEqual(Object.keys(seat).sort(), ["legalMoves", "player", "status", "view"]);
    deepStrictEqual(Object.keys(random).sort(), ["int", "next", "shuffle"]);
    ok(Object.isFrozen(seat.view.hand) && Object.isFrozen(seat.legalMoves));
    ok(!("debug" in seat.status) && !("note" in seat.legalMoves[0]));
    seen.push(seat.player);
    const index = seat.view.hand.indexOf(Math.max(...seat.view.hand));
    const result = await direct.playChecked(seat.player, seat.legalMoves[index]);
    strictEqual(result.status, "accepted");
    return index;
  };
  const result = await simulateMatch(trial, {
    agents: { Cy: choose, Bob: choose, Alice: choose }, maxDecisions: 3,
  });
  deepStrictEqual(result, { status: "finished", winners: ["Cy"], decisionCount: 3 });
  deepStrictEqual(seen, ["Alice", "Bob", "Cy"]);
  deepStrictEqual(trial.engine.history.map(action => action.type), ["game:play", "game:play", "game:play"]);
  deepStrictEqual(trial.exportRecord(), direct.exportRecord());
  deepStrictEqual(trial.exportRecord().decisions.at(-1)?.appliedRules, ["score"]);
  const replayed = await auction.replay(JSON.parse(JSON.stringify(trial.exportRecord())));
  deepStrictEqual(replayed.state, direct.state);
  deepStrictEqual(host.exportRecord(), initial);
});

await test("public status needs no private projection; scheduling honors changed priority and skips empty menus", async () => {
  const views: string[] = [];
  const game = defineGame({
    ...sealedBids,
    observations: {
      ...observations,
      status(state) {
        const activePlayers = ["Cy", "Bob", "Alice"].filter(player => !(player in state.bids));
        return { phase: "playing", activePlayers, debug: state.deck };
      },
      view(context) { views.push(context.player); return observations.view(context); },
      legalMoves: context => context.player === "Cy" ? [] : observations.legalMoves(context),
    },
  });
  const match = await game.create({ opponent: 4, third: 8 }, { seed: 12 });
  const activePlayers = ["Cy", "Bob", "Alice"];
  deepStrictEqual(match.status(), { phase: "playing", activePlayers });
  deepStrictEqual(await simulateMatch(match, { agents: {}, maxDecisions: 0 }),
    { status: "limit", activePlayers, decisionCount: 0 });
  deepStrictEqual(views, []);
  const order: string[] = [];
  const choose: SimulationAgent<View, Moves> = ({ player }) => { order.push(player); return 0; };
  const result = await simulateMatch(match, { agents: { Alice: choose, Bob: choose }, maxDecisions: 5 });
  deepStrictEqual(order, ["Bob", "Alice"]);
  deepStrictEqual(result, { status: "stalled", activePlayers: ["Cy"], decisionCount: 2 });
  // @ts-expect-error unrecorded matches also reject export at runtime
  throws(() => match.exportRecord(), /not recording/);
});

await test("draws, exhausted budgets and no active seats are distinct, including on a resumed prefix", async () => {
  const match = await auction.create({ opponent: 5 }, recorded);
  const pass: SimulationAgent<View, Moves> = ({ legalMoves }) => legalMoves.length - 1;
  const options = { agents: { Alice: pass, Bob: pass }, maxDecisions: 1 };
  deepStrictEqual(await simulateMatch(match, options), { status: "limit", activePlayers: ["Bob"], decisionCount: 1 });
  const resumed = auction.restore(match.snapshot());
  ok(resumed.recording);
  deepStrictEqual(await simulateMatch(resumed, options), { status: "finished", winners: [], decisionCount: 1 });
  deepStrictEqual(await simulateMatch(resumed, { agents: {}, maxDecisions: 0 }),
    { status: "finished", winners: [], decisionCount: 0 });
  deepStrictEqual(resumed.exportRecord().decisions.map(d => d.player), ["Alice", "Bob"]);
  strictEqual(match.exportRecord().decisions.length, 1);

  const empty = await defineGame({
    ...sealedBids,
    observations: { ...observations, status: () => ({ phase: "playing", activePlayers: [] }) },
  }).create({ opponent: 1 }, { seed: 0 });
  deepStrictEqual(await simulateMatch(empty, options), { status: "stalled", activePlayers: [], decisionCount: 0 });
});

await test("the next choice and final report wait for attached post-commit rules", async () => {
  let settled = 0;
  const game = defineGame({
    ...sealedBids,
    install(engine) {
      const observer = new RuleEngine(engine);
      engine.useRuleEngine(observer);
      observer.addRule("observe-bid", (_, action) => action?.type === "game:play", async () => {
        await new Promise<void>(resolve => setImmediate(resolve));
        settled++;
      });
    },
  });
  const match = await game.create({ opponent: 4 }, { seed: 0 });
  const seen: number[] = [];
  const bid = () => { seen.push(settled); return 0; };
  const result = await simulateMatch(match, { maxDecisions: 2, agents: { Alice: bid, Bob: bid } });
  deepStrictEqual(seen, [0, 1]);
  strictEqual(result.status, "finished");
  strictEqual(settled, 2);
  ok(match.engine.ruleEngine?.isIdle);
});

const dice = defineGame<{ rolls: number[] }, { roll: void; wait: void }, void, { last: number }>({
  id: "simulated-dice",
  setup: (_, { random }) => ({ rolls: [random.int(6)] }),
  moves: {
    roll: { apply: ({ state, random }) => ({ rolls: [...state.rolls, random.int(6)] }) },
    wait: { apply: ({ state }) => ({ ...state }) },
  },
  observations: {
    players: () => ["A", "B"],
    status: ({ rolls }) => rolls.length === 5
      ? { phase: "finished", winners: ["A", "B"] }
      : { phase: "playing", activePlayers: [rolls.length % 2 ? "A" : "B"] },
    view: ({ state }) => ({ last: state.rolls.at(-1)! }),
    legalMoves: () => [{ type: "roll" }, { type: "wait" }],
  },
});

await test("per-seat streams repeat independently of match draws and other agents' consumption", async () => {
  async function run(seed: number, agentSeed: number, extra = false) {
    const match = await dice.create(undefined, { seed, record: true });
    const samples: Record<string, number[]> = { A: [], B: [] };
    let previous: GameRandom | undefined;
    const choose: SimulationAgent<{ last: number }, { roll: void; wait: void }> = async ({ player }, random) => {
      if (previous) throws(() => previous!.next());
      previous = random;
      await Promise.resolve();
      samples[player].push(random.next());
      if (extra && player === "A") random.shuffle([1, 2, 3]);
      return 0;
    };
    const result = await simulateMatch(match, { agents: { A: choose, B: choose }, agentSeed, maxDecisions: 4 });
    deepStrictEqual(result, { status: "finished", winners: ["A", "B"], decisionCount: 4 });
    ok(previous);
    throws(() => previous!.next());
    return { samples, record: match.exportRecord() };
  }
  const base = await run(42, 0);
  deepStrictEqual(await run(42, 0), base);
  notDeepStrictEqual(base.samples.A, base.samples.B);
  const extra = await run(42, 0, true);
  notDeepStrictEqual(extra.samples.A, base.samples.A);
  deepStrictEqual(extra.samples.B, base.samples.B);
  deepStrictEqual(extra.record, base.record);
  const other = await run(42, 0xffff_ffff);
  notDeepStrictEqual(other.samples, base.samples);
  deepStrictEqual(other.record, base.record);
  deepStrictEqual((await run(123, 0)).samples, base.samples);
  const direct = await dice.create(undefined, recorded);
  for (const player of ["A", "B", "A", "B"]) await direct.play(player, { type: "roll" });
  deepStrictEqual(base.record, direct.exportRecord());
});

await test("accepted no-ops count toward a hard limit and do not consume game randomness", async () => {
  const match = await dice.create(undefined, recorded);
  const { initial } = match.exportRecord();
  let calls = 0;
  const result = await simulateMatch(match, {
    maxDecisions: 7, agents: { A: ({ legalMoves }, random) => {
      if (++calls > 7) throw new Error("budget exceeded");
      random.next();
      return legalMoves.findIndex(move => move.type === "wait");
    } },
  });
  deepStrictEqual(result, { status: "limit", activePlayers: ["A"], decisionCount: 7 });
  strictEqual(calls, 7);
  deepStrictEqual(match.exportRecord().decisions.map(d => d.after), Array(7).fill(initial));
});

await test("rejected and failed moves stop at the accepted prefix with host diagnostics", async () => {
  for (const rejectMove of [true, false]) {
    const game = defineGame({
      ...sealedBids,
      rules: [{ name: "check", async resolve({ player, random, reject }) {
        if (player !== "Bob") return undefined;
        random.next();
        if (rejectMove) reject("sealed refusal");
        throw new Error("scoring failure");
      } }],
    });
    const match = await game.create({ opponent: 4, third: 1 }, recorded);
    const result = await simulateMatch(match, { maxDecisions: 5, agents: { Alice: () => 0, Bob: () => 0 } });
    const expected = rejectMove
      ? { status: "rejected", code: "ILLEGAL_MOVE", message: "sealed refusal" }
      : { status: "failed", stateMayHaveChanged: false, message: "scoring failure" };
    deepStrictEqual(result, {
      ...expected, stage: "move", player: "Bob", decisionCount: 1, move: match.observe("Bob").legalMoves[0],
    });
    const record = match.exportRecord();
    strictEqual(record.decisions.length, 1);
    deepStrictEqual((await game.replay(record)).state, match.state);
    deepStrictEqual(match.state.bids, { Alice: 2 });
  }
});

await test("missing agents, invalid menu indices and thrown errors never submit a decision", async () => {
  const match = await auction.create({ opponent: 8 }, recorded);
  const initial = match.exportRecord();
  const history = match.engine.history.length;
  const bad: SimulationAgent<View, Moves>[] = [
    () => -1, () => NaN, () => 0.5, seat => seat.legalMoves.length,
    async () => { throw new Error("agent offline"); },
    () => { throw Object.create(null); },
  ];
  for (const agents of [{}, ...bad.map(Alice => ({ Alice }))]) {
    const result = await simulateMatch(match, { maxDecisions: 1, agents });
    ok(result.status === "failed" && result.stage === "agent" && result.player === "Alice");
    strictEqual(result.decisionCount, 0);
  }
  strictEqual(match.engine.history.length, history);
  deepStrictEqual(match.exportRecord(), initial);
  for (const maxDecisions of [-1, 0.5, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    await rejects(simulateMatch(match, { maxDecisions, agents: {} }), /maxDecisions/);
  }
  for (const agentSeed of [-1, 1.5, 2 ** 32]) {
    await rejects(simulateMatch(match, { agentSeed, maxDecisions: 1, agents: {} }), /agentSeed/);
  }
});

await test("missing or invalid observations fail before handing anything to an agent", async () => {
  const plain = await defineGame({ id: "unprojected", setup: () => ({ secret: 1 }), moves: {} })
    .create(undefined, { seed: 0 });
  const invalid = await defineGame({
    ...sealedBids,
    observations: { ...observations, status: () => ({ phase: "playing", activePlayers: ["Unknown"] }) },
  }).create({ opponent: 1 }, { seed: 0 });
  let calls = 0;
  const options = { maxDecisions: 1, agents: { Unknown: () => calls++ } };
  // @ts-expect-error a JavaScript caller can still pass an unprojected match
  for (const result of [await simulateMatch(plain, options), await simulateMatch(invalid, options)]) {
    ok(result.status === "failed" && result.stage === "observation" && !result.decisionCount);
  }
  strictEqual(calls, 0);
});

await test("discarding undo metadata alone cannot invalidate an agent decision", async () => {
  const match = await dice.create(undefined, { seed: 0 });
  const agent = () => {
    match.engine.historyManager.invalidateCheckpoints();
    return 0;
  };
  const result = await simulateMatch(match, { agents: { A: agent }, maxDecisions: 1 });
  strictEqual(result.decisionCount, 1);
  await match.close();
});

await test("an intervening no-op invalidates an async choice and parallel runs cannot share one match", async () => {
  const match = await dice.create(undefined, { seed: 0 });
  let release!: (index: number) => void;
  const choice = new Promise<number>(resolve => { release = resolve; });
  const pending = simulateMatch(match, { agents: { A: () => choice }, maxDecisions: 1 });
  const options = { agents: { A: () => 0 }, maxDecisions: 1 };
  await rejects(simulateMatch(match, options), /busy/);
  const branch = match.fork();
  strictEqual((await simulateMatch(branch, options)).decisionCount, 1);
  await match.play("A", { type: "wait" });
  release(0);
  const result = await pending;
  ok(result.status === "rejected" && result.code === "STALE_POSITION" && result.decisionCount === 0);
  strictEqual(match.state.rolls.length, 1);
  strictEqual((await simulateMatch(match, options)).decisionCount, 1);
  deepStrictEqual(match.state, branch.state);
});

console.log(`\n${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);

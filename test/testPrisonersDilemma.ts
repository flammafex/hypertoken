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
  createHumanAdapter, createMcpAdapter, createRLAdapter, GameReplayDivergenceError, simulateBatch, simulateMatch,
} from "hypertoken-monorepo";
import { mulberry32 } from "hypertoken-monorepo/engine";
import { MemoryAdapter } from "hypertoken-monorepo/storage";
import {
  PAYOFFS, pdStatistics, prisonersDilemma, PrisonersDilemmaParallel, prisonersDilemmaRL, runTournament, STRATEGIES,
  type PDConfig, type PDMatch, type PDStrategy,
} from "../examples/prisoners-dilemma/index.js";
import { pdEpisodes09, pdTournament09 } from "./fixtures/prisonersDilemma09.js";
import { finish, frameHash, test } from "./referenceGame.js";

const zero = { p1: 0, p2: 0 };
const configs: Record<keyof typeof pdEpisodes09, PDConfig> = {
  single: { maxRounds: 1 },
  standard: { maxRounds: 25 },
  signed: {
    maxRounds: 32, agentNames: ["Zoe", "Ada"],
    payoffs: {
      CC: { p1: 2.25, p2: 3.5 }, CD: { p1: -2, p2: 4 },
      DC: { p1: 5, p2: -1.5 }, DD: { p1: -0.25, p2: -1 },
    },
  },
  zero: { maxRounds: 9, payoffs: { CC: zero, CD: zero, DC: zero, DD: zero } },
};

for (const key of Object.keys(configs) as (keyof typeof configs)[]) {
  await test(`0.9 ${key}: parallel frames, masks, joint actions, payoffs, history and statistics`, async () => {
    const env = new PrisonersDilemmaParallel(configs[key]);
    const masks = () => env.possibleAgents.map(p => env.actionMask(p));
    try {
      for (const [seed, hash] of pdEpisodes09[key].entries()) {
        const next = mulberry32(seed + 100);
        const frames: unknown[] = [[await env.reset(seed), masks()]];
        while (env.agents.length) {
          ok(frames.length <= configs[key].maxRounds!);
          const actions = Object.fromEntries(env.agents.map(p => [p, Math.floor(next() * 2)]));
          frames.push([actions, await env.step(actions), masks()]);
        }
        strictEqual(frameHash([frames, env.getHistory(), env.getStatistics()]), hash, `seed ${seed}`);
      }
    } finally {
      await env.close();
    }
  });
}

await test("0.9 tournament: every decision and the complete standings of all 91 pairings", async () => {
  const decisions: [string, string][] = [];
  const entries = Object.values(STRATEGIES).map(({ name, choose }): PDStrategy => ({
    name,
    async choose(observation, random) {
      const { player, view, legalMoves } = observation;
      strictEqual(player, name);
      strictEqual(view.choice, null);
      strictEqual(view.history[0].length, view.history[1].length);
      const slot = await choose(observation, random);
      decisions.push([player, legalMoves[slot].type === "cooperate" ? "C" : "D"]);
      return slot;
    },
  }));
  const result = await runTournament(entries, { rounds: 50, seed: 42 });
  strictEqual(result.totalGames, 91);
  strictEqual(decisions.length, 9100);
  strictEqual(frameHash(decisions), pdTournament09.decisions);
  strictEqual(frameHash(result), pdTournament09.results);
  strictEqual(result.standings[0].name, "Soft Majority");
  strictEqual(result.standings[0].totalScore, 1794);
});

const options: PDConfig = { agentNames: ["Ada", "Bo"], maxRounds: 2 };
const accepted = { status: "accepted" };
const illegal = { status: "rejected", code: "ILLEGAL_MOVE" };

await test("Either player can commit first; the other seat cannot distinguish C from D through any adapter", async () => {
  async function seen(match: PDMatch, name: string) {
    const seat = match.forPlayer(name);
    return {
      seat: seat.observe(), human: createHumanAdapter(seat).observe(),
      mcp: await createMcpAdapter(seat).callTool("game_observe"), rl: createRLAdapter(seat, prisonersDilemmaRL()).observe(),
    };
  }
  for (const [first, second] of [["Ada", "Bo"], ["Bo", "Ada"]]) {
    const left = await prisonersDilemma.create(options, { seed: 1, record: true });
    const right = left.fork();
    try {
      const ui = createHumanAdapter(left.forPlayer(first));
      const opening = ui.observe();
      deepStrictEqual(opening.choices.map(c => c.label), ["cooperate", "defect"]);
      deepStrictEqual(await ui.play(opening.menuId, 0), accepted);
      await right.play(first, { type: "defect" });
      strictEqual(ui.observe().view.choice, "C");
      strictEqual(right.observe(first).view.choice, "D");
      deepStrictEqual(ui.observe().choices, []);
      const prefix = left.exportRecord();
      deepStrictEqual(await left.forPlayer(first).play({ type: "defect" }), illegal);
      deepStrictEqual(left.exportRecord(), prefix);
      deepStrictEqual(left.status(), { phase: "playing", activePlayers: [second] });
      const other = await seen(left, second);
      deepStrictEqual(other, await seen(right, second));
      deepStrictEqual(other.seat.view.history, ["", ""]);
      deepStrictEqual(other.seat.view.scores, [0, 0]);
      strictEqual(other.seat.view.choice, null);
      deepStrictEqual(other.rl.observation, [0.5, 0.5, 0, 0, 0]);
      strictEqual(other.rl.reward, 0);
      deepStrictEqual(other.rl.info, {});
      const tools = createMcpAdapter(left.forPlayer(second));
      const menu = await tools.callTool("game_observe");
      ok(!menu.isError);
      const reply = await tools.callTool("game_play", { menuId: menu.structuredContent.menuId, index: 1 });
      deepStrictEqual(reply.structuredContent, accepted);
      deepStrictEqual(left.observe(first).view.scores, first === "Ada" ? [0, 5] : [5, 0]);
      deepStrictEqual(left.state.pending, [null, null]);
      deepStrictEqual(left.exportRecord().decisions.map(d => d.appliedRules), [[], ["score-round"]]);
    } finally {
      await Promise.all([left.close(), right.close()]);
    }
  }
});

await test("A sealed decision survives fork, snapshot, storage, compaction and verified replay", async () => {
  const match = await prisonersDilemma.create(options, { seed: 79, record: true });
  const copies: PDMatch[] = [];
  try {
    await match.play("Bo", { type: "defect" });
    const prefix = match.exportRecord();
    const storage = new MemoryAdapter();
    await match.persist(storage);
    const resumed = await prisonersDilemma.resume(storage);
    ok(resumed);
    copies.push(resumed, match.fork(), prisonersDilemma.restore(match.snapshot()), await prisonersDilemma.replay(prefix));
    resumed.compact();
    for (const game of [match, ...copies]) {
      ok(game.recording);
      deepStrictEqual(game.exportRecord(), prefix);
      deepStrictEqual(game.observe("Ada").view.history, ["", ""]);
      strictEqual(game.observe("Bo").view.choice, "D");
      const rl = createRLAdapter(game.forPlayer("Ada"), prisonersDilemmaRL());
      deepStrictEqual(await rl.play(rl.observe().menuId, 0), accepted);
      await game.play("Ada", { type: "defect" });
      await game.play("Bo", { type: "cooperate" });
      deepStrictEqual(game.status(), { phase: "finished", winners: [] });
      deepStrictEqual(game.state.history, ["CD", "DC"]);
      deepStrictEqual(game.state.scores, [5, 5]);
      deepStrictEqual(await game.forPlayer("Ada").play({ type: "defect" }), illegal);
      deepStrictEqual(game.exportRecord(), match.exportRecord());
    }
    const record = match.exportRecord();
    ok(record.decisions.every(d => d.after.cursor === 79), "strategy draws never advance the game stream");
    const replay = await prisonersDilemma.replay(record);
    copies.push(replay);
    deepStrictEqual(replay.state, match.state);
    const corrupt = JSON.parse(JSON.stringify(record));
    corrupt.decisions[0].move.type = "cooperate";
    await rejects(prisonersDilemma.replay(corrupt), error =>
      error instanceof GameReplayDivergenceError && error.decisionIndex === 0 && error.component === "position");
  } finally {
    await Promise.all([match, ...copies].map(game => game.close()));
  }
});

await test("RL pays only settled rounds, including skipped frames and exact fractional payoffs", async () => {
  const payoffs = { ...PAYOFFS, CC: { p1: 0.1, p2: -0.1 } };
  const table = { ...options, maxRounds: 3, payoffs };
  const match = await prisonersDilemma.create(table, { seed: 3 });
  const env = new PrisonersDilemmaParallel(table);
  try {
    const ada = createRLAdapter(match.forPlayer("Ada"), prisonersDilemmaRL(), { fromStart: true });
    const bo = createRLAdapter(match.forPlayer("Bo"), prisonersDilemmaRL());
    await env.reset(3);
    for (let i = 1; i <= 3; i++) {
      await match.play("Ada", { type: "cooperate" });
      const waiting = ada.observe();
      deepStrictEqual(waiting.actionMask, [false, false]);
      strictEqual(waiting.reward, 0);
      await match.play("Bo", { type: "cooperate" });
      const result = await env.step({ Bo: 0, Ada: 0 });
      const frame = ada.observe();
      strictEqual(frame.reward, 0.1);
      deepStrictEqual(result.rewards, { Ada: 0.1, Bo: -0.1 });
      deepStrictEqual(result.observations.Ada, frame.observation);
      deepStrictEqual(result.infos.Ada, frame.info);
    }
    strictEqual(bo.observe().reward, -0.1 - 0.1 - 0.1);
    strictEqual(createRLAdapter(match.forPlayer("Ada"), prisonersDilemmaRL()).observe().reward, 0);
    deepStrictEqual(env.getStatistics(), pdStatistics(match.state));
  } finally {
    await Promise.all([match.close(), env.close()]);
  }
});

await test("A parallel step needs both actions, can retry invalid input and owns its configuration and results", async () => {
  const agentNames: [string, string] = ["Ada", "Bo"];
  const payoffs = { ...PAYOFFS, DC: { p1: 7, p2: -1 } };
  const env = new PrisonersDilemmaParallel({ agentNames, payoffs, maxRounds: 1 });
  agentNames.reverse();
  payoffs.DC.p1 = 0;
  try {
    deepStrictEqual(env.possibleAgents, ["Ada", "Bo"]);
    await env.reset(5);
    await rejects(env.step({ Ada: 1 }));
    await rejects(env.step({ Ada: 1, Bo: 2 }));
    deepStrictEqual(env.getHistory(), []);
    const result = await env.step({ Ada: 1, Bo: 0 });
    deepStrictEqual(result.rewards, { Ada: 7, Bo: -1 });
    result.rewards.Ada = 100;
    env.getHistory()[0].actions.Ada = 0;
    deepStrictEqual(env.getHistory(), [{ round: 1, actions: { Ada: 1, Bo: 0 }, rewards: { Ada: 7, Bo: -1 } }]);
    strictEqual(env.getStatistics().winner, "Ada");
    await rejects(env.step({ Ada: 0, Bo: 0 }));
  } finally {
    await env.close();
  }
  throws(() => new PrisonersDilemmaParallel({ maxRounds: 0 }), /positive integer/);
  await rejects(prisonersDilemma.create({ agentNames: ["Ada", "Ada"] }), /distinct/);
  await rejects(prisonersDilemma.create({ payoffs: { ...PAYOFFS, CD: { p1: 0, p2: Infinity } } }));
  await rejects(runTournament([STRATEGIES.random, STRATEGIES.random]), /distinct/);
});

await test("Seeded simulation can stop after one commitment, replay stochastic play and count mutual draws", async () => {
  const { alwaysCooperate, titForTat, random, adaptive } = STRATEGIES;
  const agents = { Ada: random.choose, Bo: adaptive.choose };
  const match = await prisonersDilemma.create(options, { seed: 11, record: true });
  try {
    deepStrictEqual(await simulateMatch(match, { agents, maxDecisions: 1, agentSeed: 11 }),
      { status: "limit", activePlayers: ["Bo"], decisionCount: 1 });
    deepStrictEqual(match.state.scores, [0, 0]);
    strictEqual(match.exportRecord().decisions[0].after.cursor, 11);
  } finally {
    await match.close();
  }
  const batch = () => simulateBatch(prisonersDilemma, { ...options, maxRounds: 15 }, {
    count: 5, seed: 145, maxDecisions: 30, record: true,
    createAgents: i => i === 0 ? { Ada: alwaysCooperate.choose, Bo: titForTat.choose } : agents,
  });
  const report = await batch();
  deepStrictEqual(await batch(), report);
  strictEqual(report.summary.totalDecisions, 150);
  ok(report.summary.draws >= 1);
  for (const entry of report.cases) {
    const replay = await prisonersDilemma.replay(entry.record);
    try {
      const status = replay.status();
      ok(status.phase === "finished");
      deepStrictEqual(entry.result, { status: "finished", winners: status.winners, decisionCount: 30 });
      if (!entry.index) deepStrictEqual(replay.state.scores, [45, 45]);
    } finally {
      await replay.close();
    }
  }
});

finish();

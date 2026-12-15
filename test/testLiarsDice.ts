/*
 * Copyright 2026 The Carpocratian Church of Commonality and Equality, Inc.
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

import { deepStrictEqual, notDeepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  createHumanAdapter, createMcpAdapter, createRLAdapter, GameReplayDivergenceError,
  simulateBatch, simulateMatch,
} from "hypertoken-monorepo";
import { mulberry32 } from "hypertoken-monorepo/engine";
import { MemoryAdapter } from "hypertoken-monorepo/storage";
import {
  createLiarsDiceBot, liarsDice, LiarsDiceAEC, liarsDiceActionId, liarsDiceRL, seatId,
  type LiarsDiceMatch,
} from "../examples/liars-dice/index.js";
import { liarsDice09, liarsDiceBots09 } from "./fixtures/liarsDice09.js";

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

// Keep the historical fixture compact without relying on the framework's
// replay fingerprints. Preserve array order, including legal-menu order.
function frameHash(frame: object): string {
  const json = JSON.stringify(frame, (_, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]))
      : value);
  return createHash("sha256").update(json).digest("hex").slice(0, 20);
}

for (const { config, trace } of liarsDice09) {
  const { seed, ...options } = config;
  await test(`0.9 rolls, views, legal menus, AEC frames and rewards (seed ${seed})`, async () => {
    const match = await liarsDice.create(options, { seed, record: true });
    const env = new LiarsDiceAEC(config);
    try {
      await env.reset();
      for (const [i, expected] of trace.entries()) {
        const label = `seed ${seed}, boundary ${i}`;
        deepStrictEqual(match.state.diceByPlayer, expected.dice, label);
        deepStrictEqual(match.status(), expected.actor === null
          ? { phase: "finished", winners: [seatId(expected.winner!)] }
          : { phase: "playing", activePlayers: [seatId(expected.actor)] }, label);
        const frames = env.possibleAgents.map(player => {
          const { view, legalMoves } = match.observe(player);
          const ids = legalMoves.map(liarsDiceActionId);
          const mask = env.actionMask(player);
          deepStrictEqual(ids, mask.flatMap((yes, slot) => yes ? [slot] : []), `${label}: ${player}`);
          return { view, ids, mask, observation: env.observe(player) };
        });
        const frame = {
          frames, actor: env.agentSelection(), rewards: env.rewards(),
          infos: env.infos(), terminations: env.terminations(),
        };
        strictEqual(frameHash(frame), expected.checks, `${label}: ${JSON.stringify(frame)}`);
        if (expected.action === null) break;
        const move = match.observe(frame.actor).legalMoves.find(m => liarsDiceActionId(m) === expected.action);
        ok(move, label);
        await match.play(frame.actor, move);
        await env.step(expected.action);
      }
      const record = match.exportRecord();
      strictEqual(record.decisions.length, trace.length - 1);
      strictEqual(record.decisions.at(-1)!.after.cursor, record.decisions.at(-2)!.after.cursor, "no final reroll");
      deepStrictEqual(await match.forPlayer("player_0").play({ type: "liar" }), {
        status: "rejected", code: "ILLEGAL_MOVE",
      });
      deepStrictEqual(match.exportRecord(), record);
      const replay = await liarsDice.replay(JSON.parse(JSON.stringify(record)));
      try {
        deepStrictEqual(replay.state, match.state);
      } finally {
        await replay.close();
      }
      await env.reset(seed);
      deepStrictEqual(env.infos()[seatId(0)], {});
      strictEqual(env.getRoundNumber(), 1);
      strictEqual(env.getTotalDice(), options.numPlayers * options.startingDice);
    } finally {
      await env.close();
      await match.close();
    }
  });
}

await test("0.9 bot decisions with independent per-seat randomness", async () => {
  const styles = ["cautious", "balanced", "bold"] as const;
  for (const { seed, actions, winner } of liarsDiceBots09) {
    const match = await liarsDice.create({ numPlayers: styles.length, startingDice: 2 }, { seed });
    try {
      const bots = styles.map((style, i) => ({
        seat: match.forPlayer(seatId(i)), choose: createLiarsDiceBot(style), random: { next: mulberry32(seed * 31 + i) },
      }));
      for (const [i, expected] of actions.entries()) {
        const { seat, choose, random } = bots[match.state.currentPlayer];
        const source = seat.observe();
        const move = source.legalMoves[choose(source, random)];
        strictEqual(liarsDiceActionId(move), expected, `seed ${seed}, decision ${i}`);
        deepStrictEqual(await seat.play(move), { status: "accepted" });
      }
      deepStrictEqual(match.status(), { phase: "finished", winners: [seatId(winner)] });
    } finally {
      await match.close();
    }
  }
});

await test("Changing only the hidden die cannot change a player's view, choices, tools or numeric frame", async () => {
  const options = { startingDice: 1 };
  async function read(seed: number) {
    const match = await liarsDice.create(options, { seed, record: true });
    try {
      const seat = match.forPlayer("player_0");
      const before = {
        observation: seat.observe(), human: createHumanAdapter(seat).observe(),
        tools: await createMcpAdapter(seat).callTool("game_observe"),
        rl: createRLAdapter(seat, liarsDiceRL(options)).observe(),
      };
      deepStrictEqual(await seat.play({ type: "bid", payload: { quantity: 2, face: 5 } }), { status: "accepted" });
      const waiting = seat.observe();
      await match.play("player_1", { type: "liar" });
      return { before, waiting, reveal: seat.observe().view.lastReveal };
    } finally {
      await match.close();
    }
  }
  const a = await read(2);
  const b = await read(3);
  deepStrictEqual(a.before, b.before);
  deepStrictEqual(a.waiting, b.waiting);
  deepStrictEqual(a.reveal?.diceByPlayer, [[5], [2]]);
  deepStrictEqual(b.reveal?.diceByPlayer, [[5], [1]]);
  notDeepStrictEqual(a.reveal?.loser, b.reveal?.loser);
});

await test("Human, MCP and RL seats continue the same recorded challenge after fork, restore and resume", async () => {
  const options = { numPlayers: 3, startingDice: 2 };
  const match = await liarsDice.create(options, { seed: 24, record: true });
  const copies: LiarsDiceMatch[] = [];
  try {
    const human = createHumanAdapter(match.forPlayer("player_0"));
    const mcp = createMcpAdapter(match.forPlayer("player_1"));
    const opening = human.observe();
    deepStrictEqual(await human.play(opening.menuId, 0), { status: "accepted" });
    const reply = await mcp.callTool("game_observe");
    ok(!reply.isError);
    const { menuId, choices } = reply.structuredContent;
    deepStrictEqual(choices[1].move, { type: "bid", payload: { quantity: 1, face: 3 } });
    ok(!(await mcp.callTool("game_play", { menuId, index: 1 })).isError);

    const prefix = match.exportRecord();
    const store = new MemoryAdapter();
    await match.persist(store);
    const resumed = await liarsDice.resume(store);
    ok(resumed);
    copies.push(resumed, match.fork(), liarsDice.restore(match.snapshot()), await liarsDice.replay(prefix));
    const rl = createRLAdapter(match.forPlayer("player_2"), liarsDiceRL(options));
    const frame = rl.observe();
    ok(frame.actionMask[0]);
    deepStrictEqual(await rl.play(frame.menuId, 0), { status: "accepted" });
    const after = match.exportRecord();
    strictEqual(after.decisions.length, 3);
    deepStrictEqual(match.state.diceByPlayer, [[2, 3], [6, 5], [4]]);
    for (const copy of copies) {
      ok(copy.recording);
      deepStrictEqual(copy.exportRecord(), prefix);
      await copy.play("player_2", { type: "liar" });
      deepStrictEqual(copy.state, match.state);
      deepStrictEqual(copy.exportRecord(), after);
    }
    await copies[0].play("player_2", { type: "bid", payload: { quantity: 2, face: 4 } });
    deepStrictEqual(match.exportRecord(), after, "a branch changed its parent");
    const corrupt = JSON.parse(JSON.stringify(after));
    corrupt.decisions[2].after.cursor = prefix.decisions[1].after.cursor;
    await rejects(liarsDice.replay(corrupt), error =>
      error instanceof GameReplayDivergenceError && error.decisionIndex === 2 && error.component === "random");
  } finally {
    await Promise.all([match, ...copies].map(copy => copy.close()));
  }
});

await test("Batch seeds reproduce complete bot games and their verified records", async () => {
  const options = { numPlayers: 3, startingDice: 2 };
  const createAgents = () => ({
    player_0: createLiarsDiceBot("bold"), player_1: createLiarsDiceBot(), player_2: createLiarsDiceBot("cautious"),
  });
  const maxDecisions = 200;
  const report = await simulateBatch(liarsDice, options, {
    seed: 42, count: 3, startIndex: 8, maxDecisions, record: true, createAgents,
  });
  strictEqual(report.summary.statusCounts.finished, 3);
  const sample = report.cases[1];
  ok(sample.record);
  const match = await liarsDice.create(options, { seed: sample.seed, record: true });
  const replay = await liarsDice.replay(sample.record);
  try {
    const result = await simulateMatch(match, { agents: createAgents(), agentSeed: sample.agentSeed, maxDecisions });
    deepStrictEqual(result, sample.result);
    deepStrictEqual(match.exportRecord(), sample.record);
    deepStrictEqual(replay.state, match.state);
  } finally {
    await match.close();
    await replay.close();
  }
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

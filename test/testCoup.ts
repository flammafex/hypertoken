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
import {
  createHumanAdapter, createMcpAdapter, createRLAdapter, GameReplayDivergenceError,
  simulateBatch, simulateMatch,
} from "hypertoken-monorepo";
import { MemoryAdapter } from "hypertoken-monorepo/storage";
import {
  coup, CoupAEC, coupActionId, coupMoveName, coupRL, createCoupBot, seatId, type CoupMatch,
} from "../examples/coup/index.js";
import { coup09 } from "./fixtures/coup09.js";
import { finish, frameHash, test } from "./referenceGame.js";

for (const { config, trace } of coup09) {
  const { seed, numPlayers } = config;
  await test(`0.9 deck, claims, all seat menus, AEC observations and rewards (seed ${seed})`, async () => {
    const game = await coup.create({ numPlayers }, { seed, record: true });
    const env = new CoupAEC(config);
    try {
      await env.reset();
      const names = env.getActionNames();
      for (const [i, [seat, phase, action, expected]] of trace.entries()) {
        const label = `seed ${seed}, boundary ${i} (${phase})`;
        // In 0.9 the browser supplied a public log to the bots separately.
        const { claimWindow, ...state } = game.state;
        const actor = env.agentSelection();
        strictEqual(actor, seatId(seat), label);
        strictEqual(state.phase, phase, label);
        const frames = env.possibleAgents.map(player => {
          const { legalMoves, view: { recentClaims, ...view } } = game.observe(player);
          const ids = legalMoves.map(coupActionId);
          deepStrictEqual(ids.map(id => names[id]), legalMoves.map(coupMoveName), label);
          return { view, ids, mask: env.actionMask(player), observation: env.observe(player) };
        });
        const frame = { state, frames, actor, rewards: env.rewards(), infos: env.infos(), terminations: env.terminations() };
        strictEqual(frameHash(frame), expected, `${label}: ${JSON.stringify(frame)}`);
        const activePlayers = env.possibleAgents.filter((_, index) => frames[index].ids.length);
        deepStrictEqual(game.status(), action === null
          ? { phase: "finished", winners: [seatId(state.winner!)] }
          : { phase: "playing", activePlayers }, label);
        if (action === null) break;
        const move = game.observe(actor).legalMoves.find(m => coupMoveName(m) === action);
        ok(move, label);
        await game.play(actor, move);
        await env.step(names.indexOf(action));
      }
      const record = game.exportRecord();
      strictEqual(record.decisions.length, trace.length - 1);
      deepStrictEqual(record.decisions.at(-1)!.appliedRules, ["last-standing"]);
      deepStrictEqual(env.agents, []);
      const replay = await coup.replay(JSON.parse(JSON.stringify(record)));
      try {
        deepStrictEqual(replay.state, game.state);
      } finally {
        await replay.close();
      }
      await env.reset();
      deepStrictEqual(env.infos().player_0, {});
      strictEqual(env.agentSelection(), "player_0");
    } finally {
      await env.close();
      await game.close();
    }
  });
}

await test("Different hands, draws and private keeps produce identical opponent frames", async () => {
  async function exchange(seed: number, indices: [number, number]) {
    const game = await coup.create({ numPlayers: 3 }, { seed, record: true });
    try {
      const seat = game.forPlayer("player_1");
      const human = createHumanAdapter(seat);
      const tools = createMcpAdapter(seat);
      const rl = createRLAdapter(seat, coupRL());
      const read = async () => ({
        observation: seat.observe(), human: human.observe(),
        tools: await tools.callTool("game_observe"), rl: rl.observe(),
      });
      const opening = await read();
      await game.play("player_0", { type: "exchange" });
      const response = await read();
      await game.play("player_2", { type: "pass" });
      const options = game.observe("player_0").view.exchangeOptions;
      const waiting = await read();
      strictEqual(waiting.observation.view.exchangeOptions, null);
      deepStrictEqual(waiting.observation.legalMoves, []);
      ok(waiting.rl.observation.slice(-20).every(value => value === 0));
      await game.play("player_0", { type: "keep", payload: { indices } });
      const after = await read();
      deepStrictEqual(after.observation.view.recentClaims, [{ player: 0, claimedRole: "ambassador" }]);
      return { options, kept: game.state.players[0].cards, visible: { opening, response, waiting, after } };
    } finally {
      await game.close();
    }
  }
  // Player 1 has Contessa/Duke in both deals.
  const a = await exchange(2, [0, 1]);
  const b = await exchange(3, [2, 3]);
  const c = await exchange(2, [2, 3]);
  notDeepStrictEqual(a.options, b.options);
  notDeepStrictEqual(a.kept, c.kept);
  deepStrictEqual(a.visible, b.visible);
  deepStrictEqual(a.visible, c.visible);
});

await test("One response closes a window; illegal blocks, targets and private choices are atomic", async () => {
  for (const numPlayers of [1, 2.5, 7]) await rejects(coup.create({ numPlayers }, { seed: 1 }), RangeError);
  const game = await coup.create({ numPlayers: 3 }, { seed: 7, record: true });
  try {
    const actor = game.forPlayer("player_0");
    const responder = createRLAdapter(game.forPlayer("player_1"), coupRL());
    const illegal = { status: "rejected", code: "ILLEGAL_MOVE" };
    deepStrictEqual(await actor.play({ type: "steal", payload: { target: 0 } }), illegal);
    deepStrictEqual(await actor.play({ type: "assassinate", payload: { target: 1 } }), illegal);
    await game.play("player_0", { type: "steal", payload: { target: 2 } });
    deepStrictEqual(game.status(), { phase: "playing", activePlayers: ["player_1", "player_2"] });
    const stale = responder.observe();
    ok(stale.actionMask[22]);
    deepStrictEqual(await actor.play({ type: "challenge" }), illegal);
    await game.play("player_2", { type: "pass" });
    const prefix = game.exportRecord();
    deepStrictEqual(game.status(), { phase: "playing", activePlayers: ["player_2"] });
    deepStrictEqual(await responder.play(stale.menuId, 22), { status: "rejected", code: "STALE_POSITION" });
    deepStrictEqual(await game.forPlayer("player_1").play({ type: "block", payload: { role: "captain" } }), illegal);
    deepStrictEqual(await game.forPlayer("player_2").play({ type: "block", payload: { role: "duke" } }), illegal);
    deepStrictEqual(game.exportRecord(), prefix);
    await game.play("player_2", { type: "block", payload: { role: "captain" } });
    deepStrictEqual(game.status(), { phase: "playing", activePlayers: ["player_0", "player_1"] });
    await game.play("player_1", { type: "pass" });
    await game.play("player_1", { type: "exchange" });
    await game.play("player_2", { type: "pass" });
    const before = game.exportRecord();
    const state = game.state;
    const keep = { type: "keep", payload: { indices: [0, 2] } } as const;
    deepStrictEqual(await actor.play(keep), illegal);
    for (const indices of [[0], [0, 0], [2, 1], [0, 4]] as const) {
      deepStrictEqual(await game.forPlayer("player_1").play({ type: "keep", payload: { indices } }), illegal);
    }
    deepStrictEqual(game.exportRecord(), before);
    deepStrictEqual(game.state, state);
  } finally {
    await game.close();
  }
});

await test("Human, MCP and RL seats continue a private exchange and proof across saved and replayed branches", async () => {
  const game = await coup.create({ numPlayers: 3 }, { seed: 7, record: true });
  const copies: CoupMatch[] = [];
  try {
    const human = createHumanAdapter(game.forPlayer("player_0"), coupMoveName);
    const rl = createRLAdapter(game.forPlayer("player_1"), coupRL());
    const tools = createMcpAdapter(game.forPlayer("player_2"));
    const opening = human.observe();
    const exchange = opening.choices.find(c => c.move.type === "exchange")!;
    deepStrictEqual(await human.play(opening.menuId, exchange.index), { status: "accepted" });
    const reply = await tools.callTool("game_observe");
    ok(!reply.isError);
    const { choices, menuId } = reply.structuredContent;
    deepStrictEqual(choices.map(c => c.move.type), ["challenge", "pass"]);
    ok(!(await tools.callTool("game_play", { menuId, index: 1 })).isError);
    const menu = human.observe();
    deepStrictEqual(menu.view.exchangeOptions, ["assassin", "captain", "duke", "captain"]);
    const keep = menu.choices.find(c => c.label === "keep:0,2")!;
    const prefix = game.exportRecord();
    const storage = new MemoryAdapter();
    await game.persist(storage);
    const resumed = await coup.resume(storage);
    ok(resumed);
    copies.push(resumed, game.fork(), coup.restore(game.snapshot()), await coup.replay(prefix));
    resumed.compact();
    deepStrictEqual(await human.play(menu.menuId, keep.index), { status: "accepted" });
    const frame = rl.observe();
    ok(frame.actionMask[2]);
    deepStrictEqual(await rl.play(frame.menuId, 2), { status: "accepted" }); // Tax
    const challenge = await tools.callTool("game_observe");
    ok(!challenge.isError);
    ok(!(await tools.callTool("game_play", { menuId: challenge.structuredContent.menuId, index: 0 })).isError);
    const after = game.exportRecord();
    strictEqual(game.state.mustLoseInfluence, 2);
    strictEqual(after.decisions.length, 5);
    const cursors = after.decisions.map(d => d.after.cursor);
    strictEqual(cursors[0], after.initial.cursor);
    strictEqual(cursors[1], cursors[0]);
    ok(cursors[2] !== cursors[1] && cursors[2] === cursors[3] && cursors[4] !== cursors[3]);
    for (const copy of copies) {
      ok(copy.recording);
      deepStrictEqual(copy.exportRecord(), prefix);
      await copy.play("player_0", keep.move);
      await copy.play("player_1", { type: "tax" });
      await copy.play("player_2", { type: "challenge" });
      deepStrictEqual(copy.state, game.state);
      deepStrictEqual(copy.exportRecord(), after);
    }
    const corrupt = JSON.parse(JSON.stringify(after));
    corrupt.decisions[2].move.payload.indices = [0, 1]; // legal, different private outcome
    await rejects(coup.replay(corrupt), error =>
      error instanceof GameReplayDivergenceError && error.decisionIndex === 2 && error.component === "position");
  } finally {
    await Promise.all([game, ...copies].map(copy => copy.close()));
  }
});

await test("Seeded simulation batches and replay reproduce multi-seat decisions", async () => {
  const options = { numPlayers: 3 };
  const createAgents = () => ({
    player_0: createCoupBot("cautious"), player_1: createCoupBot(), player_2: createCoupBot("bold"),
  });
  const maxDecisions = 300;
  const report = await simulateBatch(coup, options, {
    seed: 42, startIndex: 7, count: 3, maxDecisions, record: true, createAgents,
  });
  strictEqual(report.summary.statusCounts.finished, 3);
  const sample = report.cases[1];
  ok(sample.record);
  const game = await coup.create(options, { seed: sample.seed, record: true });
  const replay = await coup.replay(sample.record);
  try {
    const result = await simulateMatch(game, { agents: createAgents(), agentSeed: sample.agentSeed, maxDecisions });
    deepStrictEqual(result, sample.result);
    deepStrictEqual(game.exportRecord(), sample.record);
    deepStrictEqual(replay.state, game.state);
  } finally {
    await replay.close();
    await game.close();
  }
});

finish();

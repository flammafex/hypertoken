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

import { deepStrictEqual, notDeepStrictEqual, ok, rejects, strictEqual, throws } from "node:assert/strict";
import {
  createHumanAdapter, createMcpAdapter, createRLAdapter, GameReplayDivergenceError,
  simulateBatch, simulateMatch, type SimulationAgent,
} from "hypertoken-monorepo";
import { MemoryAdapter } from "hypertoken-monorepo/storage";
import {
  hanabi, HanabiAEC, hanabiActionId, hanabiRL, seatId,
  type HanabiMatch, type HanabiMoves, type HanabiPlayerView,
} from "../examples/hanabi/index.js";
import { hanabi09 } from "./fixtures/hanabi09.js";
import { finish, frameHash, test } from "./referenceGame.js";

for (const { config, score, ending, actions, checks, names } of hanabi09) {
  const { numPlayers, seed } = config;
  await test(`0.9 deal, hints, draws, menus, observations and shared rewards through ${ending}`, async () => {
    const game = await hanabi.create({ numPlayers }, { seed, record: true });
    const env = new HanabiAEC(config);
    try {
      await env.reset();
      strictEqual(frameHash(env.getActionNames()), names);
      strictEqual(checks.length, actions.length + 1);
      for (const [i, expected] of checks.entries()) {
        const label = `seed ${seed}, boundary ${i}`;
        const actor = env.agentSelection();
        // 0.9 kept the deck outside getState() and reported its size.
        const position = game.state;
        const state = { ...position, deckSize: position.deck.length };
        const frames = env.possibleAgents.map(player => {
          const seat = game.observe(player);
          const ids = seat.legalMoves.map(move => hanabiActionId(move, seat));
          return { view: seat.view, ids, mask: env.actionMask(player), observation: env.observe(player) };
        });
        const frame = { state, frames, actor, rewards: env.rewards(), infos: env.infos(), terminations: env.terminations() };
        strictEqual(frameHash(frame), expected, label);
        if (i === actions.length) break;
        deepStrictEqual(game.status(), { phase: "playing", activePlayers: [actor] });
        const seat = game.observe(actor);
        const move = seat.legalMoves.find(m => hanabiActionId(m, seat) === actions[i]);
        ok(move, label);
        await game.play(actor, move);
        await env.step(actions[i]);
      }
      strictEqual(env.getScore(), score);
      deepStrictEqual(game.status(), { phase: "finished", winners: ending === "perfect" ? env.possibleAgents : [] });
      deepStrictEqual(env.agents, []);
      for (const player of env.possibleAgents) {
        strictEqual(env.last(player).reward, score, "each seat earns exactly the team score");
        strictEqual(env.last(player).reward, 0);
      }
      const record = game.exportRecord();
      strictEqual(record.decisions.length, actions.length);
      ok(record.decisions.every(d => d.after.cursor === record.initial.cursor), "only setup shuffles");
      const replay = await hanabi.replay(JSON.parse(JSON.stringify(record)));
      try {
        deepStrictEqual(replay.state, game.state);
      } finally {
        await replay.close();
      }
      await env.reset();
      strictEqual(env.getScore(), 0);
      deepStrictEqual(env.infos().player_0, {});
      strictEqual(env.last().reward, 0);
    } finally {
      await env.close();
      await game.close();
    }
  });
}

await test("Different own cards are indistinguishable through every adapter until revealed", async () => {
  async function read(seed: number) {
    const game = await hanabi.create({}, { seed, record: true });
    try {
      const seat = game.forPlayer("player_0");
      const human = createHumanAdapter(seat);
      const tools = createMcpAdapter(seat);
      const rl = createRLAdapter(seat, hanabiRL());
      const frames = async () => ({
        seat: seat.observe(), human: human.observe(), tools: await tools.callTool("game_observe"), rl: rl.observe(),
      });
      const visibleToPartner = game.observe("player_1").view.otherHands;
      const before = await frames();
      await game.play("player_0", { type: "hint", payload: { targetPlayer: 1, hintType: "number", value: 1 } });
      const waiting = await frames();
      await game.play("player_1", { type: "hint", payload: { targetPlayer: 0, hintType: "color", value: "green" } });
      const hinted = await frames();
      const knowledge = hinted.seat.view.myKnowledge;
      strictEqual(knowledge[0].color, "green");
      strictEqual(knowledge[0].number, null);
      deepStrictEqual(knowledge[1].notColors, ["green"]);
      ok(Object.isFrozen(knowledge[1].notColors));
      await game.play("player_0", { type: "play", payload: { cardIndex: 0 } });
      return { visibleToPartner, privateFrames: { before, waiting, hinted }, reveal: seat.observe().view.lastActionResult };
    } finally {
      await game.close();
    }
  }
  // Same partner hand in the same order. Our first card is green 2 vs green 3.
  const a = await read(486);
  const b = await read(569);
  notDeepStrictEqual(a.visibleToPartner, b.visibleToPartner);
  deepStrictEqual(a.privateFrames, b.privateFrames);
  notDeepStrictEqual(a.reveal, b.reveal);
});

await test("Rejected hints cannot teach the target; repeated hints cost tokens without duplicate exclusions", async () => {
  for (const numPlayers of [1, 2.5, 6]) {
    await rejects(hanabi.create({ numPlayers }, { seed: 0 }), RangeError);
    throws(() => new HanabiAEC({ numPlayers }), RangeError);
  }
  const game = await hanabi.create({}, { seed: 7, record: true });
  try {
    const a = game.forPlayer("player_0");
    const b = game.forPlayer("player_1");
    const before = game.snapshot();
    const illegal = { status: "rejected", code: "ILLEGAL_MOVE" };
    deepStrictEqual(await a.play({ type: "discard", payload: { cardIndex: 0 } }), illegal);
    deepStrictEqual(await a.play({ type: "play", payload: { cardIndex: 5 } }), illegal);
    deepStrictEqual(await b.play({ type: "play", payload: { cardIndex: 0 } }), illegal);
    for (const targetPlayer of [0, 1, 2]) {
      deepStrictEqual(await a.play({ type: "hint", payload: { targetPlayer, hintType: "color", value: "red" } }), illegal);
    }
    deepStrictEqual(game.snapshot(), before);
    for (let i = 0; i < 8; i++) {
      await game.play(seatId(i % 2), { type: "hint", payload: { targetPlayer: 1 - i % 2, hintType: "number", value: 1 } });
    }
    deepStrictEqual(b.observe().view.myKnowledge[0].notNumbers, [1]);
    strictEqual(a.observe().view.infoTokens, 0);
    ok(a.observe().legalMoves.every(move => move.type !== "hint"));
    deepStrictEqual(await a.play({ type: "hint", payload: { targetPlayer: 1, hintType: "number", value: 1 } }), illegal);
    strictEqual(game.exportRecord().decisions.length, 8);
  } finally {
    await game.close();
  }
});

await test("Human, MCP and RL seats continue a hint through a draw, recovery and verified replay", async () => {
  const options = { numPlayers: 3 };
  const game = await hanabi.create(options, { seed: 7, record: true });
  const copies: HanabiMatch[] = [];
  try {
    const human = createHumanAdapter(game.forPlayer("player_0"));
    const tools = createMcpAdapter(game.forPlayer("player_1"));
    const rl = createRLAdapter(game.forPlayer("player_2"), hanabiRL(options));
    const opening = human.observe();
    const hint = opening.choices.find(({ move }) =>
      move.type === "hint" && move.payload.targetPlayer === 1 && move.payload.value === 1);
    ok(hint);
    deepStrictEqual(await human.play(opening.menuId, hint.index), { status: "accepted" });
    const response = await tools.callTool("game_observe");
    ok(!response.isError);
    const menu = response.structuredContent;
    deepStrictEqual(menu.view.myKnowledge.map(k => k.number), [null, 1, 1, null, null]);
    const prefix = game.exportRecord();
    const storage = new MemoryAdapter();
    await game.persist(storage);
    const resumed = await hanabi.resume(storage);
    ok(resumed);
    copies.push(resumed, game.fork(), hanabi.restore(game.snapshot()), await hanabi.replay(prefix));
    resumed.compact();
    const play = menu.choices[1];
    ok(!(await tools.callTool("game_play", { menuId: menu.menuId, index: play.index })).isError);
    const after = game.observe("player_1").view;
    deepStrictEqual(after.myKnowledge.map(k => k.number), [null, 1, null, null, null]);
    deepStrictEqual(after.myKnowledge[4].notNumbers, []);
    deepStrictEqual(human.observe().view.otherHands[0].cards[4], { color: "yellow", number: 1 });
    const frame = rl.observe();
    strictEqual(frame.reward, 1);
    ok(frame.actionMask[10]);
    deepStrictEqual(await rl.play(frame.menuId, 10), { status: "accepted" });
    strictEqual(rl.observe().reward, 0);
    deepStrictEqual(human.observe().view.myKnowledge.map(k => k.color), ["red", "red", null, null, null]);
    const complete = game.exportRecord();
    for (const copy of copies) {
      ok(copy.recording);
      deepStrictEqual(copy.exportRecord(), prefix);
      await copy.play("player_1", play.move);
      await copy.play("player_2", { type: "hint", payload: { targetPlayer: 0, hintType: "color", value: "red" } });
      deepStrictEqual(copy.state, game.state);
      deepStrictEqual(copy.exportRecord(), complete);
    }
    const corrupt = JSON.parse(JSON.stringify(complete));
    corrupt.decisions[0].move.payload.value = 4; // A legal hint, but for a different card.
    await rejects(hanabi.replay(corrupt), error =>
      error instanceof GameReplayDivergenceError && error.decisionIndex === 0 && error.component === "position");
  } finally {
    await Promise.all([game, ...copies].map(copy => copy.close()));
  }
});

await test("A single RL seat collects teammates' points scored between its own decisions", async () => {
  // The five-player perfect game: four teammates play before seat zero acts again.
  const { config: { numPlayers, seed }, actions } = hanabi09[2];
  const game = await hanabi.create({ numPlayers }, { seed });
  try {
    const rl = createRLAdapter(game.forPlayer("player_0"), hanabiRL({ numPlayers }));
    const rewards: number[] = [];
    for (const action of actions) {
      const status = game.status();
      ok(status.phase === "playing");
      const [actor] = status.activePlayers;
      if (actor === "player_0") {
        const frame = rl.observe();
        rewards.push(frame.reward);
        strictEqual(frame.info.score, game.state.score);
        deepStrictEqual(await rl.play(frame.menuId, action), { status: "accepted" });
      } else {
        const seat = game.observe(actor);
        await game.play(actor, seat.legalMoves.find(move => hanabiActionId(move, seat) === action)!);
      }
    }
    const end = rl.observe();
    rewards.push(end.reward);
    ok(end.terminated);
    // Plays by seats 1-4, then seat 0's own play plus two more.
    deepStrictEqual(rewards.slice(0, 3), [0, 4, 3]);
    strictEqual(rewards.reduce((sum, reward) => sum + reward, 0), 25);
    strictEqual(rl.observe().reward, end.reward, "rereading a frame returns the same reward");
  } finally {
    await game.close();
  }
});

await test("Seat-only agents reproduce the recorded batch and team score", async () => {
  const choose: SimulationAgent<HanabiPlayerView, HanabiMoves> = ({ legalMoves }, random) => random.int(legalMoves.length);
  const createAgents = () => ({ player_0: choose, player_1: choose });
  const maxDecisions = 100;
  const batch = await simulateBatch(hanabi, {}, { seed: 12, count: 3, maxDecisions, record: true, createAgents });
  strictEqual(batch.summary.statusCounts.finished, 3);
  const sample = batch.cases[1];
  ok(sample.record);
  const game = await hanabi.create({}, { seed: sample.seed, record: true });
  const replay = await hanabi.replay(sample.record);
  try {
    const result = await simulateMatch(game, { agents: createAgents(), agentSeed: sample.agentSeed, maxDecisions });
    deepStrictEqual(result, sample.result);
    deepStrictEqual(game.exportRecord(), sample.record);
    deepStrictEqual(game.state, replay.state);
  } finally {
    await game.close();
    await replay.close();
  }
});

finish();

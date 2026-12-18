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
  simulateBatch, simulateMatch,
} from "hypertoken-monorepo";
import { mulberry32 } from "hypertoken-monorepo/engine";
import { MemoryAdapter } from "hypertoken-monorepo/storage";
import {
  aggressivePolicy, createPokerBot, nextPokerHand, poker, PokerAEC, pokerActionMask, pokerRL, randomPolicy, SelfPlayManager,
  type PokerAECConfig, type PokerMatch,
} from "../examples/poker/index.js";
import { pokerEpisodes09 } from "./fixtures/poker09.js";
import { finish, frameHash, test } from "./referenceGame.js";

const configs: Record<keyof typeof pokerEpisodes09, PokerAECConfig> = {
  basic: {},
  richExtended: { richObservations: true, extendedActions: true },
  shaped: { rewardShaping: true },
  allOptions: { richObservations: true, extendedActions: true, rewardShaping: true },
  shortStacks: { startingChips: 3 },
  halfBlinds: { smallBlind: 0.5, bigBlind: 0.5, startingChips: 7 },
};

function withoutShaping({ shapedReward, ...info }: Record<string, unknown>) {
  return info;
}

for (const [name, config] of Object.entries(configs) as [keyof typeof configs, PokerAECConfig][]) {
  const shaped = Boolean(config.rewardShaping);
  await test(`0.9 ${name} episodes: deals, seats, features, masks, infos and ${shaped ? "unshaped results" : "rewards"}`, async () => {
    for (const [seed, length, traceHash, lastHash, structureHash] of pokerEpisodes09[name]) {
      const env = new PokerAEC(config);
      const random = mulberry32(seed + 100);
      try {
        await env.reset(seed);
        const settled = env.terminations()[env.possibleAgents[0]];
        // 0.9 left the dealer selected when setup ended the hand. Now no seat acted.
        if (settled) strictEqual(env.agentSelection(), env.possibleAgents[0]);
        const trace = [];
        while (trace.length < 200) {
          const actor = env.agentSelection();
          const frames = env.possibleAgents.map(p => [env.observe(p), env.actionMask(p)]);
          const legal = env.actionMask(actor).flatMap((yes, i) => yes ? [i] : []);
          const action = env.agents.length && legal.length ? legal[Math.floor(random() * legal.length)] : null;
          trace.push([settled ? null : actor, frames, env.infos(), env.terminations(), env.rewards(), action] as const);
          if (action === null) break;
          await env.step(action);
        }
        const last = env.possibleAgents.map(p => {
          const { reward, info, terminated, observation } = env.last(p);
          return [p, reward, info, terminated, observation] as const;
        });
        const label = `${name} seed ${seed}`;
        strictEqual(trace.length - 1, length, label);
        if (shaped) {
          const structure = frameHash([
            trace.map(([actor, frames, infos, terms, , action]) => [
              actor, frames, Object.fromEntries(Object.entries(infos).map(([p, info]) => [p, withoutShaping(info)])), terms, action,
            ]),
            last.map(([p, , info, terminated, observation]) => [p, withoutShaping(info), terminated, observation]),
          ]);
          strictEqual(structure, structureHash, label);
          for (const [p, reward, info] of last) {
            strictEqual(info.shapedReward.baseReward, info.chips - 100, label);
            strictEqual(reward, trace.reduce((sum, step) => sum + step[4][p], 0), label);
            ok(Number.isFinite(reward), label);
          }
        } else {
          strictEqual(frameHash(trace), traceHash, label);
          strictEqual(frameHash(last), lastHash, label);
        }
      } finally {
        await env.close();
      }
    }
  });
}

await test("Opponent hole cards are invisible to every adapter until a contested showdown", async () => {
  const original = await poker.create({ playerNames: ["Ada", "Bo"] }, { seed: 7 });
  const swapped = original.fork();
  try {
    // Replace only Bo's cards with two unused cards. The future board is fixed.
    const state = swapped.state;
    const bo = state.players.find(p => p.name === "Bo")!;
    const used = [...state.deck, ...state.players.flatMap(p => p.holeCards)];
    bo.holeCards = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"]
      .filter(rank => !used.some(card => card.rank === rank && card.suit === "clubs"))
      .slice(0, 2).map(rank => ({ rank, suit: "clubs" }));
    await swapped.engine.dispatch("game:setPosition", { value: state });
    notDeepStrictEqual(swapped.state.players[1].holeCards, original.state.players[1].holeCards);
    async function seen(match: PokerMatch) {
      const seat = match.forPlayer("Ada");
      return {
        seat: seat.observe(), human: createHumanAdapter(seat).observe(),
        tools: await createMcpAdapter(seat).callTool("game_observe"), rl: createRLAdapter(seat, pokerRL()).observe(),
      };
    }
    // Calls and checks to a showdown, comparing Ada's frames before each move.
    for (let step = 0; original.status().phase === "playing"; step++) {
      deepStrictEqual(await seen(swapped), await seen(original), `step ${step}`);
      const actor = original.observe("Ada").view.currentPlayer!;
      const move = original.observe(actor).legalMoves.find(m => m.type === "call" || m.type === "check")!;
      await original.play(actor, move);
      await swapped.play(actor, move);
    }
    const shown = [original, swapped].map(match => match.observe("Ada").view);
    deepStrictEqual(shown[0].communityCards, shown[1].communityCards);
    notDeepStrictEqual(shown[0].opponentHoleCards, shown[1].opponentHoleCards);
    ok(shown.every(view => view.opponentHoleCards?.length === 2), "a contested showdown reveals both hands");
  } finally {
    await Promise.all([original.close(), swapped.close()]);
  }
});

await test("Illegal bets are rejected atomically and the next hand carries stacks, button and rebuys", async () => {
  const match = await poker.create({ stacks: [0, 140] }, { seed: 31, record: true });
  try {
    deepStrictEqual(match.state.players.map(p => p.chips + p.totalBetThisRound), [100, 140], "an empty stack rebuys");
    throws(() => nextPokerHand(match.state), /Finish the current hand/);
    const button = "player_1";
    deepStrictEqual(match.status(), { phase: "playing", activePlayers: [button] });
    const before = match.exportRecord();
    const illegal = { status: "rejected", code: "ILLEGAL_MOVE" };
    const seat = match.forPlayer(button);
    deepStrictEqual(await seat.play({ type: "check" }), illegal, "cannot check facing the big blind");
    deepStrictEqual(await seat.play({ type: "raise", payload: { potFraction: [1, 4] } }), illegal, "no quarter-pot size");
    deepStrictEqual(await match.forPlayer("player_0").play({ type: "fold" }), illegal, "out of turn");
    deepStrictEqual(match.exportRecord(), before);
    await match.play(button, { type: "allIn" });
    const response = match.observe("player_0");
    deepStrictEqual(pokerActionMask(response), [true, false, false, false, false, true], "a short stack can only fold or call all-in");
    await match.play("player_0", { type: "fold" });
    deepStrictEqual(match.status(), { phase: "finished", winners: ["player_1"] });
    const next = nextPokerHand(match.state);
    deepStrictEqual({ stacks: next.stacks, dealer: next.dealer, handNumber: next.handNumber }, { stacks: [98, 142], dealer: 0, handNumber: 2 });
    const second = await poker.create(next, { seed: 32 });
    try {
      const view = second.observe("player_0").view;
      deepStrictEqual([view.dealer, view.handNumber, view.player.chips + view.player.committed], ["player_0", 2, 98]);
    } finally {
      await second.close();
    }
  } finally {
    await match.close();
  }
});

await test("Human, MCP and RL seats continue a hand across fork, restore, resume and verified replay", async () => {
  const game = await poker.create({ playerNames: ["Ada", "Bo"] }, { seed: 12, record: true });
  const copies: PokerMatch[] = [];
  try {
    const human = createHumanAdapter(game.forPlayer("Bo"));
    const tools = createMcpAdapter(game.forPlayer("Ada"));
    const rl = createRLAdapter(game.forPlayer("Ada"), pokerRL());
    const menu = human.observe();
    strictEqual(menu.view.currentPlayer, "Bo");
    const raise = menu.choices.find(c => c.move.type === "raise")!;
    deepStrictEqual(await human.play(menu.menuId, raise.index), { status: "accepted" });
    const reply = await tools.callTool("game_observe");
    ok(!reply.isError);
    const call = reply.structuredContent.choices.find(c => c.move.type === "call")!;
    const prefix = game.exportRecord();
    // mulberry32-v1 stores the generator word, not a count of draws.
    strictEqual(prefix.initial.cursor, (12 + 51 * 0x6D2B79F5) >>> 0, "one draw per swap of a full deck");
    const storage = new MemoryAdapter();
    await game.persist(storage);
    const resumed = await poker.resume(storage);
    ok(resumed);
    copies.push(resumed, game.fork(), poker.restore(game.snapshot()), await poker.replay(prefix));
    resumed.compact();
    ok(!(await tools.callTool("game_play", { menuId: reply.structuredContent.menuId, index: call.index })).isError);
    const frame = rl.observe();
    strictEqual(frame.observation.length, 20);
    deepStrictEqual(await rl.play(frame.menuId, 1), { status: "accepted" }, "Ada checks the flop");
    const complete = game.exportRecord();
    strictEqual(complete.decisions.length, 3);
    ok(complete.decisions.every(d => d.after.cursor === complete.initial.cursor), "only setup shuffles");
    for (const copy of copies) {
      ok(copy.recording);
      deepStrictEqual(copy.exportRecord(), prefix);
      await copy.play("Ada", call.move);
      await copy.play("Ada", complete.decisions[2].move);
      deepStrictEqual(copy.state, game.state);
      deepStrictEqual(copy.exportRecord(), complete);
    }
    const corrupt = JSON.parse(JSON.stringify(complete));
    corrupt.decisions[0].move = { type: "allIn" }; // Legal, but a different bet.
    await rejects(poker.replay(corrupt), error =>
      error instanceof GameReplayDivergenceError && error.decisionIndex === 0 && error.component === "position");
  } finally {
    await Promise.all([game, ...copies].map(copy => copy.close()));
  }
});

await test("A short blind settles the hand during setup, and its training episode reports the result", async () => {
  const match = await poker.create({ stacks: [100, 1] }, { seed: 4, record: true });
  try {
    const status = match.status();
    ok(status.phase === "finished", "setup ran out the board");
    strictEqual(match.state.communityCards.length, 5);
    strictEqual(match.exportRecord().decisions.length, 0);
    for (const { name, chips } of match.state.players) {
      const session = match.forPlayer(name);
      const result = createRLAdapter(session, pokerRL(), { fromStart: true }).observe();
      strictEqual(result.reward, chips - (name === "player_0" ? 100 : 1));
      strictEqual(result.info.chips, chips);
      strictEqual(createRLAdapter(session, pokerRL()).observe().reward, 0, "joining after settlement pays nothing");
    }
    const replay = await poker.replay(match.exportRecord());
    try {
      deepStrictEqual(replay.state, match.state);
    } finally {
      await replay.close();
    }
  } finally {
    await match.close();
  }
  const env = new PokerAEC({ startingChips: 1, rewardShaping: true });
  try {
    await env.reset(0);
    deepStrictEqual(env.agents, []);
    const rewards = env.rewards();
    deepStrictEqual(Object.values(rewards).sort(), [-1, 1]);
    await env.step(0); // A finished episode ignores the step.
    for (const agent of env.possibleAgents) {
      const result = env.last(agent);
      strictEqual(result.reward, rewards[agent]);
      deepStrictEqual(result.info.shapedReward, {
        baseReward: rewards[agent], shapedReward: rewards[agent],
        components: { foldSavings: 0, potEquity: 0, actionQuality: 0, aggressionBonus: 0 },
      });
      strictEqual(result.info.winner, rewards[agent] > 0);
    }
  } finally {
    await env.close();
  }
});

await test("A single RL seat earns each hand's chip result; folding behind a shove is shaped against the bet", async () => {
  // Unshaped: the frames' rewards add up to the chips won or lost, blinds included.
  const match = await poker.create({}, { seed: 0 });
  try {
    const rl = createRLAdapter(match.forPlayer("player_0"), pokerRL());
    let total = rl.observe().reward;
    await match.play("player_1", { type: "allIn" });
    total += rl.observe().reward;
    await match.play("player_0", { type: "fold" });
    total += rl.observe().reward;
    strictEqual(total, -2);
    strictEqual(rl.observe().reward, -2, "rereading the final frame repeats its reward");
  } finally {
    await match.close();
  }

  // Shaped: the big blind folds 2-K offsuit to a 98-chip shove. The fold is
  // judged by the price it faced (0.9 compared it with the settled table).
  const shaped = await poker.create({}, { seed: 0 });
  try {
    const seat = shaped.forPlayer("player_0");
    const rl = createRLAdapter(seat, pokerRL({ rewardShaping: true }));
    await shaped.play("player_1", { type: "allIn" });
    rl.observe();
    await shaped.play("player_0", { type: "fold" });
    const frame = rl.observe();
    // 35% preflop equity, 98 to call into 102; shaping scale 0.1.
    const foldSavings = 98 * (1 - 0.35) / 102 * 0.1;
    strictEqual(frame.reward, -2 + foldSavings);
    deepStrictEqual(frame.info.shapedReward, {
      baseReward: -2, shapedReward: frame.reward,
      components: { foldSavings, potEquity: 0, actionQuality: 0, aggressionBonus: 0 },
    });
  } finally {
    await shaped.close();
  }
});

await test("Self-play repeats both policy streams and counts split pots independently of shaping", async () => {
  async function run() {
    const manager = new SelfPlayManager({ seed: 58, handsPerMatch: 12, envConfig: { extendedActions: true } });
    return manager.runMatches(randomPolicy, aggressivePolicy, 2);
  }
  const first = await run();
  strictEqual(first.totalHands, 24);
  deepStrictEqual(first, await run());
  const manager = new SelfPlayManager({ seed: 58, handsPerMatch: 1, envConfig: { rewardShaping: true } });
  const split = await manager.runMatch(() => 5, () => 5);
  strictEqual(split.ties, 1);
  strictEqual(split.winner, null);
  await rejects(manager.runMatch(() => -1, () => -1), /Illegal poker policy action/);
});

await test("Joining on the flop does not score a big blind's previous check", async () => {
  const hand = await poker.create({}, { seed: 5 });
  try {
    await hand.play("player_1", { type: "call" });
    await hand.play("player_0", { type: "check" });
    const blind = hand.forPlayer("player_0");
    strictEqual(blind.observe().view.phase, "flop");
    const rl = createRLAdapter(blind, pokerRL({ rewardShaping: true }));
    strictEqual(rl.observe().reward, 0);
  } finally {
    await hand.close();
  }
});

await test("Seat-only bots reproduce a recorded batch case and verify its replay", async () => {
  const createAgents = () => ({ player_0: createPokerBot("tight"), player_1: createPokerBot("loose") });
  const maxDecisions = 60;
  const report = await simulateBatch(poker, { extendedActions: true }, {
    seed: 99, count: 6, maxDecisions, record: true, createAgents,
  });
  strictEqual(report.summary.statusCounts.finished, 6);
  const sample = report.cases[4];
  ok(sample.record);
  const game = await poker.create({ extendedActions: true }, { seed: sample.seed, record: true });
  const replay = await poker.replay(sample.record);
  try {
    deepStrictEqual(await simulateMatch(game, { agents: createAgents(), agentSeed: sample.agentSeed, maxDecisions }), sample.result);
    deepStrictEqual(game.exportRecord(), sample.record);
    deepStrictEqual(replay.state, game.state);
  } finally {
    await replay.close();
    await game.close();
  }
});

finish();

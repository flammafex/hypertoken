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

import { deepStrictEqual, rejects, strictEqual, throws } from "node:assert";
import { defineGame } from "hypertoken-monorepo";
import { mulberry32, RuleEngine } from "hypertoken-monorepo/engine";
import { SessionAEC } from "hypertoken-monorepo/rl";
import type { Observation, Space } from "../ai/interface/Gym.js";
import type { AECEnvironment } from "../ai/interface/PettingZoo.js";
import { BlackjackAEC } from "../examples/blackjack/BlackjackAEC.js";
import { BlackjackEnv } from "../examples/blackjack/BlackjackEnv.js";
import { coup, CoupAEC, coupRL, type CoupMatch, type CoupMoves, type CoupPlayerView } from "../examples/coup/index.js";
import { CuttleAEC } from "../examples/cuttle/CuttleAEC.js";
import { HanabiAEC } from "../examples/hanabi/HanabiAEC.js";
import { LiarsDiceAEC } from "../examples/liars-dice/LiarsDiceAEC.js";
import { PokerAEC } from "../examples/poker/PokerAEC.js";
import { VectorizedPoker } from "../examples/poker/VectorizedPoker.js";
import { PrisonersDilemmaParallel, PAYOFFS } from "../examples/prisoners-dilemma/PrisonersDilemmaParallel.js";
import { sealedBids, type Moves as BidMoves, type View as BidView } from "./fixtures/sealedBids.js";

let passed = 0;
let failed = 0;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function test(name: string, run: () => Promise<void>): Promise<void> {
  try {
    await run();
    passed++;
    console.log(`✓ ${name}`);
  } catch (error) {
    failed++;
    console.error(`✗ ${name}`, error);
  }
}

function checkObservation(obs: Observation, space: Space): void {
  strictEqual(obs.length, space.shape!.reduce((n, dim) => n * dim, 1), "observation shape");
  for (const [i, value] of obs.entries()) {
    const low = Array.isArray(space.low) ? space.low[i] : space.low ?? -Infinity;
    const high = Array.isArray(space.high) ? space.high[i] : space.high ?? Infinity;
    assert(Number.isFinite(value) && value >= low && value <= high,
      `observation[${i}] = ${value} outside [${low}, ${high}]`);
  }
}

function legalActions(mask: boolean[] | undefined, space: Space): number[] {
  assert(mask && mask.length === space.n, `action mask shape: ${mask?.length}, expected ${space.n}`);
  assert(mask.every(value => typeof value === "boolean"), "action mask must contain booleans");
  return mask.flatMap((legal, i) => legal ? [i] : []);
}

async function aecEpisode(env: AECEnvironment, seed: number, invariant: "zero-sum" | "shared" | "bankroll" | "winner") {
  const random = mulberry32(seed + 100);
  await env.reset(seed);
  const trace = [];
  const agents = env.possibleAgents;
  assert(agents.length >= 2, "episode must start with multiple agents");
  const totals = Object.fromEntries(agents.map(agent => [agent, 0]));
  for (const agent of env.agentIteration()) {
    assert(trace.length < 500, "episode did not terminate");
    assert(env.agents.includes(agent), "current agent must be active");
    const observations = agents.map(other => {
      const obs = env.observe(other);
      checkObservation(obs, env.observationSpace(other));
      return obs;
    });
    const choices = legalActions(env.actionMask(agent), env.actionSpace(agent));
    assert(choices.length > 0, `no legal action for ${agent}`);
    const action = choices[Math.floor(random() * choices.length)];
    const last = env.last();
    deepStrictEqual(last.observation, observations[agents.indexOf(agent)]);
    assert(!last.terminated && !last.truncated, "live actor reported done");
    strictEqual(last.reward, totals[agent], "last() returns accumulated reward");
    totals[agent] = 0;
    await env.step(action);
    const rewards = env.rewards();
    const terms = env.terminations();
    const truncs = env.truncations();
    for (const name of agents) {
      assert(Number.isFinite(rewards[name]), "finite per-agent reward required");
      strictEqual(typeof terms[name], "boolean");
      strictEqual(truncs[name], false);
      totals[name] += rewards[name];
    }
    if (invariant === "zero-sum") {
      assert(Math.abs(Object.values(rewards).reduce((sum, reward) => sum + reward, 0)) < 1e-9,
        "expected zero-sum rewards");
    } else if (invariant === "shared") {
      strictEqual(new Set(Object.values(rewards)).size, 1, "all players receive the same reward");
    }
    trace.push({ agent, observations, choices, action, rewards, terms, truncs });
  }
  assert(trace.length > 0 && env.agents.length === 0, "episode should terminate");
  for (const agent of agents) {
    strictEqual(env.terminations()[agent], true);
    strictEqual(legalActions(env.actionMask(agent), env.actionSpace(agent)).length, 0);
    const last = env.last(agent);
    strictEqual(last.terminated, true);
    strictEqual(last.reward, totals[agent], "terminal rewards remain available per agent");
    checkObservation(last.observation, env.observationSpace(agent));
    if (invariant === "bankroll") strictEqual(env.rewards()[agent], Number(last.info.bankroll) - 1000);
  }
  if (invariant === "winner") {
    strictEqual(Object.values(env.rewards()).filter(reward => reward === 1).length, 1);
    strictEqual(Object.values(env.rewards()).filter(reward => reward === -1).length, agents.length - 1);
  }
  return trace;
}

async function main(): Promise<void> {
  const aecCases = [
    ["Blackjack", () => new BlackjackAEC({ numAgents: 2, numDecks: 1 }), "bankroll"],
    ["Coup", () => new CoupAEC({ numPlayers: 3 }), "winner"],
    ["Cuttle", () => new CuttleAEC(), "zero-sum"],
    ["Hanabi", () => new HanabiAEC({ numPlayers: 3 }), "shared"],
    ["Liar's Dice", () => new LiarsDiceAEC({ numPlayers: 3, startingDice: 3 }), "winner"],
    ["Poker", () => new PokerAEC(), "zero-sum"],
    ["Poker (rich observations and extended actions)", () => new PokerAEC({ richObservations: true, extendedActions: true }), "zero-sum"],
  ] as const;
  for (const [name, makeEnv, invariant] of aecCases) {
    await test(`${name}: seeded legal-action episodes`, async () => {
      const env = makeEnv();
      try {
        for (const seed of [7, 42, 123]) {
          deepStrictEqual(await aecEpisode(env, seed, invariant), await aecEpisode(env, seed, invariant));
        }
      } finally {
        await env.close();
      }
    });
  }

  await test("SessionAEC selects the match actor and releases even a partially bound episode", async () => {
    const matches: CoupMatch[] = [];
    class Episode extends SessionAEC<CoupPlayerView, CoupMoves> {
      constructor(players: string[]) {
        super({
          players,
          policy: {
            ...coupRL(),
            reward: ({ before, after }) => !before?.view.exchangeOptions && after.view.exchangeOptions ? 0.5 : 0,
            info: ({ after: { view } }) => ({ exchanging: view.exchangeOptions !== null }),
          },
          async createMatch(seed) {
            const game = await coup.create({}, { seed });
            matches.push(game);
            // Start at a response window: the actor is not the first agent.
            await game.play("player_0", { type: "exchange" });
            return game;
          },
        });
      }
      render() {}
    }
    throws(() => new Episode(["player_0", "player_0"]), RangeError);
    const invalid = new Episode(["player_0", "unknown"]);
    await rejects(invalid.reset(7));
    strictEqual(matches[0].engine.isClosed, true);
    deepStrictEqual(invalid.agents, []);
    throws(() => invalid.observe("player_0"));

    const env = new Episode(["player_0", "player_1"]);
    try {
      await env.reset(7);
      strictEqual(env.agentSelection(), "player_1");
      deepStrictEqual(env.infos(), { player_0: {}, player_1: {} }, "infos start empty");
      const engine = matches[1].engine;
      const rules = new RuleEngine(engine);
      engine.useRuleEngine(rules);
      rules.addRule("after-commit", () => true, () => new Promise<void>(resolve => setImmediate(resolve)));
      env.observe("player_0").fill(1);
      env.actionMask("player_1").fill(false);
      assert(!env.observe("player_0").slice(-20).some(Boolean), "observation exposed mutable episode data");
      assert(env.actionMask("player_1")[23], "mask exposed mutable episode data");
      await env.step(23);
      strictEqual(engine.isIdle, true, "the next seat must be able to act immediately");
      strictEqual(env.agentSelection(), "player_0");
      assert(env.observe("player_0").slice(-20).some(Boolean), "exchange should be visible");
      deepStrictEqual(env.rewards(), { player_0: 0.5, player_1: 0 });
      deepStrictEqual(env.infos(), { player_0: { exchanging: true }, player_1: { exchanging: false } });
      strictEqual(env.last().reward, 0.5);
      strictEqual(env.last().reward, 0, "reading a frame twice must not award it twice");
      await env.reset(42);
      strictEqual(matches[1].engine.isClosed, true);
      assert(!env.observe("player_0").slice(-20).some(Boolean), "old exchange survived reset");
      deepStrictEqual(env.infos().player_0, {}, "old infos survived reset");
    } finally {
      await env.close();
    }
    strictEqual(matches[2].engine.isClosed, true);
    throws(() => env.observe("player_0"));
  });

  await test("SessionAEC credits a waiting seat once when the next decision is private", async () => {
    type View = { points: number };
    type Moves = { draw: void };
    const players = ["dealer", "waiting"];
    const game = defineGame<{ count: number }, Moves, {}, View>({
      id: "private-draw",
      setup: () => ({ count: 0 }),
      observations: {
        players: () => players,
        status: ({ count }) => count === 3
          ? { phase: "finished", winners: [] }
          : { phase: "playing", activePlayers: ["dealer"] },
        view: ({ state, player }) => ({ points: player === "dealer" ? state.count : Math.min(state.count, 1) }),
        legalMoves: () => [{ type: "draw" }],
      },
      moves: { draw: { apply: ({ state }) => ({ count: state.count + 1 }) } },
    });
    class Episode extends SessionAEC<View, Moves> {
      constructor() {
        super({
          players, createMatch: seed => game.create({}, { seed }),
          policy: {
            observationSize: 1, actionCount: 1, encode: ({ view }) => [view.points / 3],
            reward: ({ before, after }) => after.view.points - (before?.view.points ?? 0),
          },
        });
      }
      render() {}
    }
    const env = new Episode();
    try {
      await env.reset(7);
      await env.step(0);
      deepStrictEqual(env.rewards(), { dealer: 1, waiting: 1 });
      await env.step(0);
      deepStrictEqual(env.rewards(), { dealer: 1, waiting: 0 });
      await env.step(0);
      strictEqual(env.last("waiting").reward, 1);
      strictEqual(env.last("dealer").reward, 3);
    } finally {
      await env.close();
    }
  });

  await test("SessionAEC info with default rewards follows the steps even when a waiting seat is never read", async () => {
    const bids = defineGame(sealedBids);
    class Auction extends SessionAEC<BidView, BidMoves> {
      constructor() {
        super({
          players: ["Alice", "Bob", "Cy"],
          createMatch: seed => bids.create({ opponent: 5, third: 3 }, { seed }),
          policy: {
            observationSize: 1, actionCount: 3, encode: ({ view }) => [view.bid === null ? 0 : 1],
            info: ({ before }) => ({
              previousActor: before?.status.phase === "playing" ? before.status.activePlayers[0] : null,
            }),
          },
        });
      }
      render() {}
    }
    const env = new Auction();
    try {
      for (const readBetweenSteps of [false, true]) {
        await env.reset(7);
        await env.step(0);
        if (readBetweenSteps) deepStrictEqual(env.infos().Cy, { previousActor: "Alice" });
        await env.step(0);
        deepStrictEqual(env.last("Cy").info, { previousActor: "Bob" });
        await env.step(0);
        deepStrictEqual(env.rewards(), { Alice: -1, Bob: 1, Cy: -1 });
      }
    } finally {
      await env.close();
    }
  });

  await test("Vectorized Poker retains both terminal rewards across auto-reset", async () => {
    async function run() {
      const env = new VectorizedPoker({ seed: 42, numEnvs: 4 });
      try {
        const initial = await env.reset();
        assert(env.getActionMasks().every(mask => mask[0]), "fold is legal in every freshly dealt hand");
        const result = await env.stepDual([0, 0, 0, 0]);
        assert(result.terminateds.every(Boolean), "fold settles each hand");
        for (let i = 0; i < 4; i++) {
          strictEqual(result.rewards0[i], -result.rewards1[i]);
          strictlyLosingSeat(result.rewards0[i], result.rewards1[i]);
        }
        assert(env.getActionMasks().every(mask => mask[0]), "new hands start after settlement");
        return { initial, result };
      } finally {
        await env.close();
        for (let i = 0; i < env.numEnvs; i++) deepStrictEqual(env.getEnv(i)!.agents, []);
      }
    }
    function strictlyLosingSeat(a: number, b: number): void {
      assert(Math.abs(a) === 1 && Math.abs(b) === 1, "fold loses the posted small blind");
    }
    deepStrictEqual(await run(), await run());
  });

  await test("Blackjack Gym: seeded rounds and bankroll rewards", async () => {
    const env = new BlackjackEnv({ numDecks: 1 });
    async function episode(seed: number) {
      const random = mulberry32(seed + 100);
      let observation = await env.reset(seed);
      const trace = [];
      let total = 0;
      for (let i = 0; i < 30; i++) {
        checkObservation(observation, env.observationSpace);
        const choices = legalActions(env.getActionMask(), env.actionSpace);
        assert(choices.length > 0, "Gym agent must have a legal action");
        const action = choices[Math.floor(random() * choices.length)];
        const result = await env.step(action);
        assert(Number.isFinite(result.reward) && !result.truncated, "valid reward and termination flags");
        total += result.reward;
        observation = result.observation;
        trace.push({ choices, action, result });
        if (result.terminated) {
          strictEqual(total, Number(result.info?.bankroll) - 1000);
          strictEqual(legalActions(env.getActionMask(), env.actionSpace).length, 0);
          checkObservation(observation, env.observationSpace);
          return trace;
        }
      }
      throw new Error("Gym episode did not terminate");
    }
    for (const seed of [7, 42, 123]) deepStrictEqual(await episode(seed), await episode(seed));
  });

  await test("Prisoner's Dilemma: simultaneous actions and payoff totals", async () => {
    const env = new PrisonersDilemmaParallel({ maxRounds: 25 });
    async function episode(seed: number) {
      const random = mulberry32(seed);
      let observations = await env.reset(seed);
      const trace = [];
      const [a, b] = env.possibleAgents;
      const scores = { [a]: 0, [b]: 0 };
      while (env.agents.length) {
        assert(trace.length < 25, "episode exceeded max rounds");
        const actions = Object.fromEntries(env.agents.map(agent => {
          checkObservation(observations[agent], env.observationSpace(agent));
          const choices = legalActions(env.actionMask(agent), env.actionSpace(agent));
          return [agent, choices[Math.floor(random() * choices.length)]];
        }));
        const result = await env.step(actions);
        const key = `${actions[a] === 0 ? "C" : "D"}${actions[b] === 0 ? "C" : "D"}` as keyof typeof PAYOFFS;
        deepStrictEqual(result.rewards, { [a]: PAYOFFS[key].p1, [b]: PAYOFFS[key].p2 });
        for (const agent of [a, b]) {
          scores[agent] += result.rewards[agent];
          strictEqual(result.infos[agent].totalScore, scores[agent]);
          strictEqual(result.terminations[agent], trace.length === 24);
          strictEqual(result.truncations[agent], false);
          checkObservation(result.observations[agent], env.observationSpace(agent));
        }
        observations = result.observations;
        trace.push({ actions, result });
      }
      strictEqual(trace.length, 25);
      deepStrictEqual(env.getStatistics().scores, scores);
      return trace;
    }
    deepStrictEqual(await episode(42), await episode(42));
    env.close();
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

await main();

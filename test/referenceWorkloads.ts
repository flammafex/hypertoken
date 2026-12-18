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

import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import {
  simulateMatch, type GameBackend, type GameEpisode, type GameInstance, type GameObservations, type GameRecord, type RLPlayerOptions,
  type SimulationAgent,
} from "hypertoken-monorepo";
import { mulberry32 } from "hypertoken-monorepo/engine";
import type { AECEnvironment } from "hypertoken-monorepo/rl";
import { liarsDice } from "../examples/liars-dice/LiarsDiceGame.js";
import { LiarsDiceAEC, liarsDiceRL } from "../examples/liars-dice/LiarsDiceAEC.js";
import { coup } from "../examples/coup/CoupGame.js";
import { CoupAEC, coupRL } from "../examples/coup/CoupAEC.js";
import { hanabi } from "../examples/hanabi/HanabiGame.js";
import { HanabiAEC, hanabiRL } from "../examples/hanabi/HanabiAEC.js";
import { poker } from "../examples/poker/PokerGame.js";
import { PokerAEC, pokerRL } from "../examples/poker/PokerAEC.js";
import { pdConfig, prisonersDilemma } from "../examples/prisoners-dilemma/PrisonersDilemmaGame.js";
import { PrisonersDilemmaParallel, prisonersDilemmaRL } from "../examples/prisoners-dilemma/PrisonersDilemmaParallel.js";
import { blackjack } from "../examples/blackjack/BlackjackGame.js";
import { BlackjackEnv, blackjackRL } from "../examples/blackjack/BlackjackEnv.js";
import { cuttle } from "../examples/cuttle/CuttleGame.js";
import { CuttleAEC, cuttleRL } from "../examples/cuttle/CuttleAEC.js";
import { frameHash } from "./referenceGame.js";

export const modes = ["checked", "simulate", "record", "replay", "train"] as const;
export type Mode = typeof modes[number];
type Environment = AECEnvironment | PrisonersDilemmaParallel | BlackjackEnv;
type Choice = { player: string; index: number; slot: number };
type Rewards = Record<string, number>;
type ExpectedMenu = { features: readonly number[]; slots: number[] };

// The environment consumes real policy slots. An index in legalMoves is not
// necessarily that slot, even for a two-action decision such as insurance.
async function train(env: Environment, seed: number, plan: Choice[], expected?: ExpectedMenu[]) {
  let index = 0;
  const frames: unknown[] | undefined = expected && [];
  function choose(player: string, mask: boolean[], features: readonly number[]) {
    const choice = plan[index++];
    if (choice?.player !== player || !mask[choice.slot]) throw new Error(`Unexpected policy menu at ${seed}:${index}`);
    if (expected) {
      deepStrictEqual(features, expected[index - 1].features);
      deepStrictEqual(mask.flatMap((legal, i) => legal ? [i] : []), expected[index - 1].slots);
    }
    frames?.push([player, mask, features]);
    return choice.slot;
  }
  let rewards: Rewards, resetMs: number;
  const opening = performance.now();
  if (env instanceof BlackjackEnv) {
    let step = await env.resetResult(seed);
    resetMs = performance.now() - opening;
    rewards = { Agent: step.reward };
    while (!step.terminated) {
      step = await env.step(choose("Agent", env.getActionMask(), step.observation));
      rewards.Agent += step.reward;
      frames?.push(step.reward);
    }
  } else if (env instanceof PrisonersDilemmaParallel) {
    let observations = await env.reset(seed);
    resetMs = performance.now() - opening;
    rewards = Object.fromEntries(env.possibleAgents.map(id => [id, 0]));
    while (env.agents.length) {
      const actions = Object.fromEntries(env.agents.map(id => [id, choose(id, env.actionMask(id), observations[id])]));
      const step = await env.step(actions);
      observations = step.observations;
      for (const id in step.rewards) rewards[id] += step.rewards[id];
      frames?.push(step.rewards);
    }
    ok(Object.values(env.terminations()).every(Boolean));
  } else {
    await env.reset(seed);
    resetMs = performance.now() - opening;
    while (env.agents.length) {
      const id = env.agentSelection();
      await env.step(choose(id, env.actionMask(id)!, env.observe(id)));
      frames?.push(env.rewards());
    }
    ok(Object.values(env.terminations()).every(Boolean));
    rewards = env.cumulativeRewards();
  }
  strictEqual(index, plan.length, `Incomplete episode for seed ${seed}`);
  return { rewards, resetMs, trainingHash: frames && frameHash(frames) };
}

type Match<S, M, V extends object> = (GameInstance<S, M, V> | GameEpisode<S, M, V>) & GameObservations<V, M>;

function workload<S, M, V extends object, O>(
  game: {
    id: string;
    version: number;
    create(options: O, config: { seed: number; record: boolean; backend: GameBackend }): Promise<Match<S, M, V>>;
    replay(input: unknown): Promise<Match<S, M, V>>;
  },
  count: number, options: (seed: number) => O, policy: RLPlayerOptions<V, M>, environment: (backend: GameBackend) => Environment,
) {
  // Build the script once, outside all measurements. Choose uniformly from
  // ascending legal policy slots, as in the migration comparisons.
  async function prepareCase(seed: number, backend: GameBackend, env: Environment) {
    const setup = options(seed);
    const match = await game.create(setup, { seed, record: true, backend });
    const next = mulberry32(seed + 100);
    const plan: Choice[] = [];
    const menus: ExpectedMenu[] = [];
    try {
      strictEqual("engine" in match, backend === "document", `Wrong backend for ${game.id}`);
      let status = match.status();
      while (status.phase === "playing") {
        ok(plan.length < 1000, `${game.id} seed ${seed} exceeded decision budget`);
        const [player] = status.activePlayers;
        const source = match.observe(player);
        const choices = source.legalMoves.map((move, index) => ({
          player, index, slot: policy.actionId?.(move, source) ?? index,
        })).sort((a, b) => a.slot - b.slot);
        const choice = choices[Math.floor(next() * choices.length)];
        ok(choice, `No decision for ${player}`);
        menus.push({ features: policy.encode(source), slots: choices.map(c => c.slot) });
        plan.push(choice);
        await match.play(player, source.legalMoves[choice.index]);
        status = match.status();
      }
      ok(match.recording);
      const text = JSON.stringify(match.exportRecord());
      const record: GameRecord<M> = JSON.parse(text);
      strictEqual(record.decisions.length, plan.length);
      const { rewards, trainingHash } = await train(env, seed, plan, menus);
      return {
        seed, setup, plan, record, rewards, status, state: match.state, trainingHash, bytes: Buffer.byteLength(text),
      };
    } finally {
      await match.close();
      await env.close();
    }
  }

  type Case = Awaited<ReturnType<typeof prepareCase>>;

  async function checked(match: Match<S, M, V>, { record }: Case) {
    for (const { player, move } of record.decisions) await match.play(player, move);
  }

  async function simulate(match: Match<S, M, V>, { plan, seed, record }: Case, players: readonly string[], verify: boolean) {
    let cursor = 0;
    const select: SimulationAgent<V, M> = ({ player, legalMoves }) => {
      const choice = plan[cursor++];
      if (player !== choice.player) throw new Error(`Unexpected actor at ${seed}:${cursor}`);
      if (verify) deepStrictEqual(legalMoves[choice.index], record.decisions[cursor - 1].move);
      return choice.index;
    };
    const agents = Object.fromEntries(players.map(player => [player, select]));
    const result = await simulateMatch(match, { agents, agentSeed: seed + 100, maxDecisions: plan.length });
    if (result.status !== "finished") throw new Error(`${game.id} seed ${seed}: ${JSON.stringify(result)}`);
    strictEqual(result.decisionCount, plan.length);
  }

  async function prepare(backend: GameBackend) {
    const env = environment(backend);
    const players = env instanceof BlackjackEnv ? ["Agent"] : env.possibleAgents;
    const cases: Case[] = [];
    for (let seed = 0; seed < count; seed++) cases.push(await prepareCase(seed, backend, env));
    const rewards: Rewards = {};
    for (const entry of cases) {
      for (const id in entry.rewards) rewards[id] = (rewards[id] ?? 0) + entry.rewards[id];
    }
    const summary = {
      game: game.id, version: game.version, matches: count, rewards,
      decisions: cases.reduce((n, entry) => n + entry.plan.length, 0),
      recordBytesPerMatch: cases.reduce((n, entry) => n + entry.bytes, 0) / count,
      hash: frameHash(cases.map(({ record, plan, status, rewards, trainingHash }) =>
        [record, plan, status, rewards, trainingHash])),
    };

    async function run(mode: Mode, verify = false) {
      let createMs = 0, closeMs = 0, exportMs = 0, saveBytes = 0;
      const start = performance.now();
      for (const entry of cases) {
        const { seed, setup, plan, record } = entry;
        if (mode === "train") {
          try {
            const { rewards, resetMs } = await train(env, seed, plan);
            createMs += resetMs;
            for (const id in entry.rewards) strictEqual(rewards[id], entry.rewards[id]);
          } finally {
            const closing = performance.now();
            await env.close();
            closeMs += performance.now() - closing;
          }
          continue;
        }
        const opening = performance.now();
        const match = mode === "replay"
          ? await game.replay(record)
          : await game.create(setup, { seed, record: mode === "record", backend });
        if (mode !== "replay") createMs += performance.now() - opening;
        try {
          if (mode === "checked") await checked(match, entry);
          if (mode === "simulate" || mode === "record") await simulate(match, entry, players, verify);
          if (mode === "record" || (mode === "replay" && verify)) {
            ok(match.recording);
            const exporting = performance.now();
            const output = match.exportRecord();
            exportMs += performance.now() - exporting;
            strictEqual(output.decisions.length, plan.length);
            if (verify) deepStrictEqual(output, record);
          }
          if (verify) {
            deepStrictEqual(match.state, entry.state);
            deepStrictEqual(match.status(), entry.status);
            strictEqual("engine" in match, mode === "replay" || backend === "document");
            if ("engine" in match && (mode === "simulate" || mode === "record")) saveBytes += match.engine.session.save().byteLength;
          }
        } finally {
          const closing = performance.now();
          await match.close();
          closeMs += performance.now() - closing;
        }
      }
      return { ms: performance.now() - start, createMs, closeMs, exportMs, saveBytes };
    }

    // Hold a fixed number of finished matches open for a separate live-heap
    // measurement. Do not include serialization buffers or exported journals.
    async function retain<T>(record: boolean, size: number, measure: () => Promise<T>) {
      const held: Match<S, M, V>[] = [];
      try {
        for (let i = 0; i < size; i++) {
          const entry = cases[i % count];
          const match = await game.create(entry.setup, { seed: entry.seed, record, backend });
          held.push(match);
          await checked(match, entry);
        }
        return await measure();
      } finally {
        for (const match of held) await match.close();
      }
    }

    // Outside the benchmark: compare every boundary, including waiting seats
    // and setup-terminal games. Unrecorded episodes must match the journal too.
    async function compareEpisodes() {
      const seats = env instanceof BlackjackEnv ? [...players, "Dealer"] : players;
      for (const { seed, setup, record } of cases) {
        const control = await game.create(setup, { seed, record: true, backend: "document" });
        const trial = await game.create(setup, { seed, record: false, backend: "memory" });
        try {
          for (let i = 0; i <= record.decisions.length; i++) {
            const label = `${game.id}, seed ${seed}, after ${i} decisions`;
            deepStrictEqual(trial.state, control.state, label);
            deepStrictEqual(trial.status(), control.status(), label);
            for (const seat of seats) deepStrictEqual(trial.observe(seat), control.observe(seat), `${label}, ${seat}`);
            if (i === record.decisions.length) break;
            const { player, move } = record.decisions[i];
            const accepted = await control.playChecked(player, move);
            strictEqual(accepted.status, "accepted", label);
            deepStrictEqual(await trial.playChecked(player, move), accepted, label);
          }
          ok(control.recording);
          deepStrictEqual(control.exportRecord(), record, `Record mismatch: ${game.id}, seed ${seed}`);
        } finally {
          await trial.close();
          await control.close();
        }
      }
    }

    return { summary, run, retain, compareEpisodes };
  }

  return { id: game.id, prepare };
}

const three = { numPlayers: 3 };
const dice = { numPlayers: 2, startingDice: 5 };
export const workloads = [
  workload(liarsDice, 16, () => dice, liarsDiceRL(dice), backend => new LiarsDiceAEC({ ...dice, backend })),
  workload(coup, 24, () => three, coupRL(), backend => new CoupAEC({ ...three, backend })),
  workload(hanabi, 24, () => three, hanabiRL(three), backend => new HanabiAEC({ ...three, backend })),
  workload(poker, 400, seed => ({
    playerNames: mulberry32(seed)() < 0.5 ? ["player_1", "player_0"] : ["player_0", "player_1"],
  }), pokerRL(), backend => new PokerAEC({ backend })),
  workload(prisonersDilemma, 4, () => pdConfig({ maxRounds: 100 }), prisonersDilemmaRL(), backend => new PrisonersDilemmaParallel({ backend })),
  workload(blackjack, 200, () => ({
    players: [{ name: "Agent", bankroll: 1000, bet: 10 }], numDecks: 1,
    minBet: 0.5, maxBet: 500, maxHands: 2, peek: "deferred" as const, allowLateSurrender: true,
  }), blackjackRL(), backend => new BlackjackEnv({ numDecks: 1, backend })),
  workload(cuttle, 16, () => ({ handLimit: 8 }), cuttleRL, backend => new CuttleAEC({ backend })),
];

// Measured independently against the complete Phase 7 tree. These hashes
// include recorded decisions, policy slots, features, masks and rewards.
export const baseline = "f723f7b17337a72a75f1af7889e48a7fc541bd73";
export const hashes: Record<string, string> = {
  "liars-dice": "dc5929f681758f7761b8",
  coup: "94d55a64a09a6a5a8077",
  hanabi: "d7ef292a16ae1ef9eecb",
  poker: "7ee1728ef3d2d080f81d",
  "prisoners-dilemma": "6bcfffe7086e52ba8663",
  blackjack: "9d8279a51aad0d116e12",
  cuttle: "db7a9daec51191804750",
};

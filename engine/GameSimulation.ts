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

import type { Engine } from "./Engine.js";
import type { CompiledGame, GameBackend, GameEpisode, GameMove, GameObservations, MoveOutcome } from "./GameDefinition.js";
import { episodeEngines } from "./EpisodeSession.js";
import { isUint32, runWithRandom, type GameRandom } from "./GameRandom.js";
import { copySetupOptions, gameFingerprint, type GameDecision, type GameRecord, type GameRecordValue } from "./GameRecord.js";
import type { PlayerObservation } from "./PlayerObservation.js";
import { isPlainObject } from "./gameData.js";

/** Choose a zero-based index in this seat's current legalMoves. */
export type SimulationAgent<View, Moves> = (
  observation: PlayerObservation<View, Moves>, random: GameRandom,
) => number | PromiseLike<number>;

export interface SimulationOptions<View, Moves> {
  readonly agents: Readonly<Record<string, SimulationAgent<View, Moves>>>;
  /** Maximum accepted moves in this call, including moves that leave the position unchanged. */
  readonly maxDecisions: number;
  /** Separate from the match seed. Each call starts fresh per-seat streams. Defaults to zero. */
  readonly agentSeed?: number;
}

/** Host-only. Failed attempts are reported here, never appended to a game record. */
export type SimulationResult<Moves> = { readonly decisionCount: number } & (
  | { readonly status: "finished"; readonly winners: readonly string[] }
  | { readonly status: "limit" | "stalled"; readonly activePlayers: readonly string[] }
  | { readonly status: "failed"; readonly stage: "observation"; readonly message: string }
  | { readonly status: "failed"; readonly stage: "agent"; readonly player: string; readonly message: string }
  | (GameDecision<Moves> & { readonly stage: "move" } & Readonly<Exclude<MoveOutcome, { status: "accepted" }>>)
);

const running = new WeakSet<Engine>();

function message(error: unknown): string {
  // Callbacks can throw any value, including objects with no string conversion.
  // Formatting diagnostics must not lose the failure stage or accepted count.
  try {
    return String(error instanceof Error ? error.message : error);
  } catch {
    return "Unknown simulation error.";
  }
}

function checkBudget(maxDecisions: number): void {
  if (!Number.isSafeInteger(maxDecisions) || maxDecisions < 0) {
    throw new RangeError("maxDecisions must be a nonnegative safe integer.");
  }
}

function simulationSeed(stream: string, seed: number, key: number | string): number {
  return parseInt(gameFingerprint(JSON.stringify([stream, seed, key])).slice(-8), 16);
}

type SimulationMatch<State, Moves, View extends object> =
  GameEpisode<State, Moves, View> & GameObservations<View, Moves>;

function simulationEngine(match: object): Engine {
  const engine = episodeEngines.get(match);
  if (!engine) throw new TypeError("Expected a match created by defineGame().");
  return engine;
}

/** Advance a host match in place through checked play. Pass match.fork() to explore a branch. */
export async function simulateMatch<State, Moves, View extends object>(
  match: SimulationMatch<State, Moves, View>,
  { agents, maxDecisions, agentSeed = 0 }: SimulationOptions<View, Moves>,
): Promise<SimulationResult<Moves>> {
  checkBudget(maxDecisions);
  if (!isUint32(agentSeed)) throw new RangeError("agentSeed must be an unsigned 32-bit integer.");
  if (!isPlainObject(agents)) throw new TypeError("Expected a simulation agent table.");
  const choices = new Map(Object.entries(agents));
  for (const [player, choose] of choices) {
    if (!player.trim() || typeof choose !== "function") throw new TypeError("Invalid simulation agent.");
  }
  const engine = simulationEngine(match);
  if (running.has(engine) || !engine.isIdle) throw new Error("Cannot simulate a busy match.");
  running.add(engine);
  try {
    return Object.freeze(await run());
  } finally {
    running.delete(engine);
  }

  async function run(): Promise<SimulationResult<Moves>> {
    const cursors = new Map<string, number>();
    for (let decisionCount = 0; ; decisionCount++) {
      const before = engine.session.state;
      const generation = engine.historyManager.timelineGeneration;
      let observation: PlayerObservation<View, Moves> | undefined;
      try {
        const status = match.status();
        if (status.phase === "finished") return { status: "finished", winners: status.winners, decisionCount };
        const { activePlayers } = status;
        if (decisionCount === maxDecisions) return { status: "limit", activePlayers, decisionCount };
        for (const player of activePlayers) {
          const candidate = match.observe(player);
          if (candidate.legalMoves.length) {
            observation = candidate;
            break;
          }
        }
        if (!observation) return { status: "stalled", activePlayers, decisionCount };
      } catch (error) {
        return { status: "failed", stage: "observation", message: message(error), decisionCount };
      }

      const { player, legalMoves } = observation;
      let move: GameMove<Moves>;
      try {
        const choose = choices.get(player);
        if (!choose) throw new Error(`No simulation agent for ${player}.`);
        // Derive by seat, not by roster order, scheduling, or another agent's draws.
        const cursor = cursors.get(player) ?? simulationSeed("agent", agentSeed, player);
        const choice = await runWithRandom(cursor, random => choose(observation, random));
        if (!Number.isSafeInteger(choice.value) || choice.value < 0 || choice.value >= legalMoves.length) {
          throw new RangeError("Agent must choose an index in legalMoves.");
        }
        move = legalMoves[choice.value];
        cursors.set(player, choice.cursor);
      } catch (error) {
        return { status: "failed", stage: "agent", player, message: message(error), decisionCount };
      }

      // An external move can leave the same menu (even the same document) in place.
      if (before !== engine.session.state || generation !== engine.historyManager.timelineGeneration || !engine.isIdle) {
        return {
          status: "rejected", stage: "move", player, move, decisionCount,
          code: "STALE_POSITION", message: "The match changed while the agent was choosing.",
        };
      }
      const outcome = await match.playChecked(player, move);
      if (outcome.status !== "accepted") return { ...outcome, stage: "move", player, move, decisionCount };
      // A separately installed RuleEngine observes committed actions asynchronously.
      if (!engine.isIdle) await match.whenIdle();
    }
  }
}

type AgentTable<View, Moves> = SimulationOptions<View, Moves>["agents"];

export interface SimulationBatchOptions<View, Moves> {
  /** Storage for each fresh match. Defaults to "document". */
  readonly backend?: GameBackend;
  /** Root seed for both independently derived streams in every case. */
  readonly seed: number;
  readonly count: number;
  /** Absolute zero-based index of the first case. Defaults to zero. */
  readonly startIndex?: number;
  readonly maxDecisions: number;
  /** Called once per successfully created match. Create fresh stateful agents here. */
  readonly createAgents: (index: number) => AgentTable<View, Moves> | PromiseLike<AgentTable<View, Moves>>;
  /** "unfinished" records during play but retains only non-finished prefixes. Defaults to false. */
  readonly record?: boolean | "unfinished";
}

export interface SimulationCase<Moves> {
  readonly index: number;
  readonly seed: number;
  readonly agentSeed: number;
  readonly result: SimulationResult<Moves> | {
    readonly status: "failed";
    readonly stage: "setup" | "start";
    readonly decisionCount: 0;
    readonly message: string;
  };
  readonly record?: GameRecord<Moves>;
  /** A journal capture failure does not replace the original move outcome. */
  readonly recordError?: string;
}

export interface SimulationBatchSummary {
  readonly count: number;
  readonly statusCounts: Readonly<Record<SimulationResult<unknown>["status"], number>>;
  /** Finished cases with no winners. */
  readonly draws: number;
  /** Each winner gets one win, including in games with shared victories. */
  readonly wins: Readonly<Partial<Record<string, number>>>;
  readonly totalDecisions: number;
  readonly meanDecisions: number;
}

/** Detached host report. It may include private setup inputs, seeds and decisions. */
export interface SimulationBatchResult<Moves> {
  readonly gameId: string;
  readonly gameVersion: number;
  readonly options?: GameRecordValue;
  readonly seed: number;
  readonly maxDecisions: number;
  readonly summary: SimulationBatchSummary;
  readonly cases: readonly SimulationCase<Moves>[];
}

/** Run independent matches in index order. A range can be rerun without executing earlier cases. */
export async function simulateBatch<State extends object, Moves extends object, Options, View extends object>(
  game: {
    create(options: Options, config: { seed: number; record: boolean; backend: GameBackend }): Promise<SimulationMatch<State, Moves, View>>;
  } & CompiledGame<State, Moves, Options, View>,
  options: Options,
  { seed, count, startIndex = 0, maxDecisions, createAgents, record = false, backend = "document" }: SimulationBatchOptions<View, Moves>,
): Promise<SimulationBatchResult<Moves>> {
  if (backend !== "memory" && backend !== "document") throw new TypeError("Unknown game backend.");
  if (!isUint32(seed)) throw new RangeError("Batch seed must be an unsigned 32-bit integer.");
  if (!isUint32(count) || count === 0) throw new RangeError("Batch count must be a positive uint32.");
  if (!isUint32(startIndex) || !isUint32(startIndex + count - 1)) {
    throw new RangeError("Batch startIndex and final index must be unsigned 32-bit integers.");
  }
  checkBudget(maxDecisions);
  if (typeof createAgents !== "function") throw new TypeError("Expected a createAgents function.");
  if (typeof record !== "boolean" && record !== "unfinished") {
    throw new TypeError('Batch record must be a boolean or "unfinished".');
  }

  const setup = copySetupOptions(options);
  const cases: SimulationCase<Moves>[] = [];
  const statusCounts = { finished: 0, limit: 0, stalled: 0, rejected: 0, failed: 0 };
  const wins = new Map<string, number>();
  let draws = 0;
  let totalDecisions = 0;
  for (let index = startIndex; index < startIndex + count; index++) {
    const entry = await runCase(index);
    cases.push(entry);
    const { result } = entry;
    statusCounts[result.status]++;
    totalDecisions += result.decisionCount;
    if (result.status === "finished") {
      if (!result.winners.length) draws++;
      for (const player of result.winners) wins.set(player, (wins.get(player) ?? 0) + 1);
    }
  }

  return Object.freeze({
    gameId: game.id, gameVersion: game.version, seed, maxDecisions,
    ...(setup === undefined ? {} : { options: setup }),
    summary: Object.freeze({
      count, statusCounts: Object.freeze(statusCounts), draws, wins: Object.freeze(Object.fromEntries(wins)),
      totalDecisions, meanDecisions: totalDecisions / count,
    }),
    cases: Object.freeze(cases),
  });

  async function runCase(index: number): Promise<SimulationCase<Moves>> {
    const gameSeed = simulationSeed("batch-game", seed, index);
    const agentSeed = simulationSeed("batch-agents", seed, index);
    let match: SimulationMatch<State, Moves, View> | undefined;
    let result: SimulationCase<Moves>["result"];
    try {
      match = await game.create(setup as Options, { seed: gameSeed, record: !!record, backend });
      const agents = await createAgents(index);
      result = await simulateMatch(match, { agents, agentSeed, maxDecisions });
    } catch (error) {
      result = Object.freeze({
        status: "failed", stage: match ? "start" : "setup", decisionCount: 0, message: message(error),
      });
    }
    const entry = { index, seed: gameSeed, agentSeed, result };
    if (!match) return Object.freeze(entry);
    try {
      if (match.recording && (record === true || (record === "unfinished" && result.status !== "finished"))) {
        return Object.freeze({ ...entry, record: match.exportRecord() });
      }
      return Object.freeze(entry);
    } catch (error) {
      return Object.freeze({ ...entry, recordError: message(error) });
    } finally {
      await simulationEngine(match).shutdown();
    }
  }
}

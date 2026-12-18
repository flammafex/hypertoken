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

import { dataProperty, isPlainObject } from "../../engine/gameData.js";
import type { PlayerObservation } from "../../engine/PlayerObservation.js";
import type { PlayerSession } from "../../engine/PlayerSession.js";
import type { ActionID, Observation, Space } from "./Gym.js";
import { ParallelEnvironment, type ParallelStepResult } from "./PettingZooParallel.js";
import { createRLProjection } from "./RLPlayer.js";
import { closeEpisode, episodePlayers, episodeSeed, featureSpace, type Episode, type SessionOptions } from "./SessionEpisode.js";

export type SessionParallelOptions<View, Moves> = SessionOptions<View, Moves>;

type Project<View, Moves> = ReturnType<typeof createRLProjection<View, Moves>>;
interface Seat<View, Moves> {
  session: PlayerSession<View, Moves>;
  project: Project<View, Moves>;
  source: PlayerObservation<View, Moves>;
  frame: ReturnType<Project<View, Moves>>;
}

/**
 * Fixed-roster simultaneous rounds. Each seat commits once; the definition
 * must keep outstanding choices legal and seal them until everyone has acted.
 * Policies see only round boundaries, while replay retains each decision.
 */
export abstract class SessionParallel<View, Moves> extends ParallelEnvironment {
  private match?: Episode<View, Moves>;
  private seats = new Map<string, Seat<View, Moves>>();
  private busy = false;

  protected constructor(private readonly options: SessionParallelOptions<View, Moves>) {
    super();
    this._possibleAgents = episodePlayers(options.players);
  }

  observationSpace(_agent: string): Space {
    return featureSpace(this.options.policy.observationSize);
  }

  actionSpace(_agent: string): Space {
    return { shape: [], n: this.options.policy.actionCount };
  }

  override actionMask(agent: string): boolean[] {
    const seat = this.seats.get(agent);
    return seat ? [...seat.frame.actionMask] : new Array(this.options.policy.actionCount).fill(false);
  }

  /** The last complete round, even if the host is submitting the next one. */
  protected current(agent: string): PlayerObservation<View, Moves> {
    const seat = this.seats.get(agent);
    if (!seat) throw new Error(`No active session for ${agent}`);
    return seat.source;
  }

  state(): Record<string, Observation> {
    return Object.fromEntries([...this.seats].map(([id, seat]) => [id, [...seat.frame.observation]]));
  }

  async reset(seed = this.options.seed): Promise<Record<string, Observation>> {
    const next = episodeSeed(seed);
    if (this.busy) throw new Error("Episode is busy");
    this.busy = true;
    try {
      await this.release();
      this.match = await this.options.createMatch(next);
      await this.match.whenIdle();
      this.resetState(this._possibleAgents);
      this.readRound(this.match);
      return this.state();
    } catch (error) {
      await this.release();
      throw error;
    } finally {
      this.busy = false;
    }
  }

  private readRound(match: Episode<View, Moves>): void {
    const status = match.status();
    if (status.phase === "playing" && (status.activePlayers.length !== this._possibleAgents.length ||
        this._possibleAgents.some(id => !status.activePlayers.includes(id)))) {
      throw new Error("Parallel rounds require every player to be active");
    }
    const seats = new Map<string, Seat<View, Moves>>();
    for (const id of this._possibleAgents) {
      const { session, project } = this.seats.get(id) ?? {
        session: match.forPlayer(id), project: createRLProjection(this.options.policy),
      };
      const source = session.observe();
      if (status.phase === "playing" && !source.legalMoves.length) throw new Error(`No choices for ${id}`);
      seats.set(id, { session, project, source, frame: project(source) });
    }
    this.seats = seats;
    if (status.phase === "finished") {
      for (const id of this._possibleAgents) this._terminations[id] = true;
    }
  }

  async step(actions: Record<string, ActionID>): Promise<ParallelStepResult> {
    if (this.busy) throw new Error("Episode is busy");
    const match = this.match;
    if (!match || !this.agents.length) throw new Error("Reset the environment before stepping");
    // Validate and capture *every* move before the first dispatch or await.
    // Re-encoding later seats during submission could change a slot's meaning.
    if (!isPlainObject(actions) || Reflect.ownKeys(actions).length !== this.seats.size) {
      throw new Error("Expected exactly one action per player");
    }
    const choices = [...this.seats].map(([id, { frame, session }]) => {
      if (!Object.hasOwn(actions, id)) throw new Error(`Missing action for ${id}`);
      const action = dataProperty(actions, id, "Parallel actions");
      const move = typeof action === "number" && Number.isSafeInteger(action) && frame.actions[action];
      if (!move) throw new RangeError(`Illegal action for ${id}`);
      return { session, move };
    });
    this.busy = true;
    try {
      for (const { session, move } of choices) {
        const result = await session.play(move);
        if (result.status !== "accepted") throw new Error(`Parallel move ${result.status} for ${session.player}`);
        await match.whenIdle();
      }
      this.readRound(match);
      const seats = [...this.seats];
      return {
        observations: this.state(),
        rewards: Object.fromEntries(seats.map(([id, { frame }]) => [id, frame.reward])),
        infos: Object.fromEntries(seats.map(([id, { frame }]) => [id, { ...frame.info }])),
        terminations: this.terminations(), truncations: this.truncations(),
      };
    } catch (error) {
      // The definition broke the simultaneous-round contract. Never continue
      // from a partial submission or publish its observations to policies.
      await this.release();
      throw error;
    } finally {
      this.busy = false;
    }
  }

  private async release(): Promise<void> {
    const match = this.match;
    this.match = undefined;
    this.seats.clear();
    this._agents = [];
    this._terminations = {};
    this._truncations = {};
    await closeEpisode(match);
  }

  async close(): Promise<void> {
    if (this.busy) throw new Error("Episode is busy");
    await this.release();
  }
}

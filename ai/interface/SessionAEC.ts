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

import type { PlayerAdapter } from "../../engine/PlayerAdapter.js";
import { firstPlayable, type GameStatus, type PlayerObservation } from "../../engine/PlayerObservation.js";
import type { ActionID, Observation, Space } from "./Gym.js";
import { AECEnvironment } from "./PettingZoo.js";
import { createRLAdapter, type RLPlayerFrame } from "./RLPlayer.js";
import { closeEpisode, episodePlayers, episodeSeed, featureSpace, type Episode, type SessionOptions } from "./SessionEpisode.js";

/** Custom reward and info callbacks see successive frames even while a seat waits. */
export type SessionAECOptions<View, Moves> = SessionOptions<View, Moves>;

/** Turn-based host for defined games. The first eligible seat with choices acts. */
export abstract class SessionAEC<View, Moves> extends AECEnvironment {
  private readonly seats = new Map<string, { adapter: PlayerAdapter<RLPlayerFrame>; frame?: RLPlayerFrame }>();
  private match?: Episode<View, Moves>;
  private busy = false;
  /** Infos stay empty until the first accepted step, or the end of a match settled in setup. */
  private reported = false;

  protected constructor(private readonly options: SessionAECOptions<View, Moves>) {
    super();
    this._possibleAgents = episodePlayers(options.players);
  }

  observationSpace(_agent: string): Space {
    return featureSpace(this.options.policy.observationSize);
  }

  actionSpace(_agent: string): Space {
    return { shape: [1], n: this.options.policy.actionCount };
  }

  async reset(seed = this.options.seed): Promise<void> {
    const next = episodeSeed(seed);
    if (this.busy) throw new Error("Episode is busy");
    this.busy = true;
    try {
      await this.release();
      this.match = await this.options.createMatch(next);
      await this.match.whenIdle();
      // Bound as the match is created, each seat's first frame includes setup.
      for (const agent of this._possibleAgents) {
        const adapter = createRLAdapter(this.match.forPlayer(agent), this.options.policy, { fromStart: true });
        this.seats.set(agent, { adapter });
      }
      this.resetState(this._possibleAgents);
      this.updateTurn(this.match.status());
    } catch (error) {
      await this.release();
      throw error;
    } finally {
      this.busy = false;
    }
  }

  private seat(agent: string) {
    const seat = this.seats.get(agent);
    if (!seat) throw new Error(`No active session for ${agent}`);
    return seat;
  }

  // One frame per seat per step for observation, mask and reward reads.
  // The adapter still rechecks its live menu when submitting the choice.
  private frame(agent: string): RLPlayerFrame {
    const seat = this.seat(agent);
    return seat.frame ??= seat.adapter.observe();
  }

  observe(agent: string): Observation {
    return [...this.frame(agent).observation];
  }

  actionMask(agent: string): boolean[] {
    if (agent === this._currentAgent) return [...this.frame(agent).actionMask];
    this.seat(agent);
    return new Array(this.options.policy.actionCount).fill(false);
  }

  /** A seat's observation of the live match, by default the selected agent's. */
  protected current(agent = this._currentAgent): PlayerObservation<View, Moves> {
    if (!this.match) throw new Error("Reset the environment before playing");
    return this.match.observe(agent);
  }

  async step(action: ActionID): Promise<void> {
    if (this.busy) throw new Error("Episode is busy");
    if (!this.match) throw new Error("Reset the environment before playing");
    // A finished episode ignores further steps until the next reset.
    if (this._terminations[this._currentAgent]) return;
    const frame = this.frame(this._currentAgent);
    if (!Number.isSafeInteger(action) || !frame.actionMask[action]) return;
    this.busy = true;
    try {
      const result = await this.seat(this._currentAgent).adapter.play(frame.menuId, action);
      if (result.status !== "accepted") throw new Error(`Episode move ${result.status}`);
      await this.match.whenIdle();
      this.updateTurn(this.match.status(), true);
    } catch (error) {
      // A committed move or an advanced adapter cannot be retried as the old turn.
      await this.release();
      throw error;
    } finally {
      this.busy = false;
    }
  }

  /** Each seat's info comes from its own latest frame. */
  protected override info(agent: string): Record<string, any> {
    return this.reported ? { ...this.frame(agent).info } : {};
  }

  private updateTurn(status: GameStatus, stepped = false): void {
    const next = new Map<string, RLPlayerFrame>();
    const { reward, info } = this.options.policy;
    // Compute every needed transition before publishing any part of the turn.
    // Only the default terminal signal can skip waiting seats.
    if (status.phase === "finished" || reward || info) {
      for (const [agent, seat] of this.seats) next.set(agent, seat.adapter.observe());
    }
    if (status.phase === "playing") {
      const actor = firstPlayable(status.activePlayers, agent => {
        const frame = next.get(agent) ?? this.seat(agent).adapter.observe();
        next.set(agent, frame);
        return frame;
      }, frame => frame.actionMask.some(Boolean));
      if (!actor) throw new Error("Episode stalled: no active seat has a legal action");
      this._currentAgent = actor.player;
    }
    this.reported = stepped || status.phase === "finished";
    this.clearStepRewards();
    for (const [agent, seat] of this.seats) {
      const frame = next.get(agent);
      // A private move can leave a waiting seat on exactly the same frame.
      // Its reward was already credited when that frame first appeared.
      if (this.reported && frame && frame !== seat.frame) this.addReward(agent, frame.reward);
      seat.frame = frame;
    }
    if (status.phase === "playing") return;
    // Keep the last actor for terminal reads. A match that ends during setup
    // has none, so select the first seat and report the result immediately.
    for (const agent of this._possibleAgents) this._terminations[agent] = true;
  }

  private async release(): Promise<void> {
    const match = this.match;
    this.match = undefined;
    this.seats.clear();
    this.reported = false;
    this._agents = [];
    this._currentAgent = "";
    this._rewards = {};
    this._cumulativeRewards = {};
    this._terminations = {};
    this._truncations = {};
    await closeEpisode(match);
  }

  async close(): Promise<void> {
    if (this.busy) throw new Error("Episode is busy");
    await this.release();
  }
}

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
import type { PlayerObservation } from "../../engine/PlayerObservation.js";
import { GymEnvironment, type Observation, type Space, type StepResult } from "./Gym.js";
import { createRLAdapter, type RLPlayerFrame } from "./RLPlayer.js";
import { closeEpisode, episodePlayers, episodeSeed, featureSpace, type Episode, type SessionOptions } from "./SessionEpisode.js";

export interface SessionGymOptions<View, Moves> extends Omit<SessionOptions<View, Moves>, "players"> {
  readonly player: string;
  /** Reward for a masked action. The episode stays at the same decision. */
  readonly invalidReward?: number;
}

/** A single policy owns every decision. Automatic moves belong to the game. */
export abstract class SessionGym<View, Moves> extends GymEnvironment {
  private episode?: {
    match: Episode<View, Moves>;
    adapter: PlayerAdapter<RLPlayerFrame>;
    frame: RLPlayerFrame;
  };

  protected constructor(private readonly options: SessionGymOptions<View, Moves>) {
    super();
    episodePlayers([options.player]);
    if (!Number.isFinite(options.invalidReward ?? 0)) throw new RangeError("Expected a finite invalid action reward");
  }

  get observationSpace(): Space {
    return featureSpace(this.options.policy.observationSize);
  }

  get actionSpace(): Space {
    return { n: this.options.policy.actionCount, shape: [] };
  }

  getActionMask(): boolean[] {
    return this.episode ? [...this.episode.frame.actionMask] : new Array(this.options.policy.actionCount).fill(false);
  }

  protected current(): PlayerObservation<View, Moves> {
    if (!this.episode) throw new Error("Reset the environment before playing");
    return this.episode.match.observe(this.options.player);
  }

  private read(match: Episode<View, Moves>, adapter: PlayerAdapter<RLPlayerFrame>): RLPlayerFrame {
    const status = match.status();
    if (status.phase === "playing" &&
        (status.activePlayers.length !== 1 || status.activePlayers[0] !== this.options.player)) {
      throw new Error("Expected the Gym player to be the only active player");
    }
    const frame = adapter.observe();
    if (!frame.terminated && !frame.actionMask.some(Boolean)) {
      throw new Error("Expected a decision for the Gym player");
    }
    return frame;
  }

  private result({ observation, reward, terminated, truncated, info }: RLPlayerFrame): StepResult {
    return { observation: [...observation], reward, terminated, truncated, info: { ...info } };
  }

  async reset(seed?: number): Promise<Observation> {
    return (await this.resetResult(seed)).observation;
  }

  /** Use this instead of reset() when setup can end the episode or pay a reward. */
  async resetResult(seed = this.options.seed): Promise<StepResult> {
    const next = episodeSeed(seed);
    await this.close();
    const match = await this.options.createMatch(next);
    try {
      await match.whenIdle();
      const adapter = createRLAdapter(match.forPlayer(this.options.player), this.options.policy, { fromStart: true });
      const frame = this.read(match, adapter);
      this.episode = { match, adapter, frame };
      return this.result(frame);
    } catch (error) {
      await closeEpisode(match);
      throw error;
    }
  }

  async step(action: number): Promise<StepResult> {
    const episode = this.episode;
    if (!episode) throw new Error("Reset the environment before playing");
    const { match, adapter, frame } = episode;
    if (frame.terminated) return { ...this.result(frame), reward: 0 };
    if (!Number.isSafeInteger(action) || !frame.actionMask[action]) {
      return {
        ...this.result(frame), reward: this.options.invalidReward ?? 0,
        info: { ...frame.info, invalidAction: true, actionAttempted: action },
      };
    }
    try {
      const outcome = await adapter.play(frame.menuId, action);
      if (outcome.status !== "accepted") throw new Error(`Episode move ${outcome.status}`);
      await match.whenIdle();
      episode.frame = this.read(match, adapter);
      return this.result(episode.frame);
    } catch (error) {
      if (this.episode === episode) await this.close();
      throw error;
    }
  }

  async close(): Promise<void> {
    const episode = this.episode;
    this.episode = undefined;
    await closeEpisode(episode?.match);
  }
}

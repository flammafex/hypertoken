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

import type { GameObservations } from "../../engine/GameDefinition.js";
import type { PlayerAdapter } from "../../engine/PlayerAdapter.js";
import type { GameStatus, PlayerObservation } from "../../engine/PlayerObservation.js";
import type { PlayerSession } from "../../engine/PlayerSession.js";
import type { ActionID, Observation, Space } from "./Gym.js";
import { AECEnvironment } from "./PettingZoo.js";
import { createRLAdapter, type RLPlayerFrame, type RLPlayerOptions } from "./RLPlayer.js";

interface Episode<View, Moves> extends GameObservations<View, Moves> {
  forPlayer(player: string): PlayerSession<View, Moves>;
  whenIdle(): Promise<void>;
  close(): Promise<void>;
}

export interface SessionAECOptions<View, Moves> {
  /** Fixed roster and spaces are available to the bridge before the first reset. */
  readonly players: readonly string[];
  /** The default observation space assumes features normalized to [0, 1]. */
  readonly policy: RLPlayerOptions<View, Moves>;
  readonly seed?: number;
  /** Create a fresh match owned by this environment. */
  readonly createMatch: (seed?: number) => Promise<Episode<View, Moves>>;
}

/** Turn-based host for defined games. The first active seat answers each decision. */
export abstract class SessionAEC<View, Moves> extends AECEnvironment {
  private readonly adapters = new Map<string, PlayerAdapter<RLPlayerFrame>>();
  private match?: Episode<View, Moves>;

  protected constructor(private readonly options: SessionAECOptions<View, Moves>) {
    super();
    this._possibleAgents = [...options.players];
    if (!this._possibleAgents.length || new Set(this._possibleAgents).size !== this._possibleAgents.length) {
      throw new RangeError("Expected a nonempty roster of distinct players");
    }
  }

  observationSpace(_agent: string): Space {
    const n = this.options.policy.observationSize;
    return { shape: [n], low: new Array(n).fill(0), high: new Array(n).fill(1) };
  }

  actionSpace(_agent: string): Space {
    return { shape: [1], n: this.options.policy.actionCount };
  }

  async reset(seed = this.options.seed): Promise<void> {
    // Bridge seeds are integers. Only their low word enters the match.
    if (seed !== undefined && !Number.isSafeInteger(seed)) throw new TypeError("Expected an integer seed");
    await this.close();
    this.match = await this.options.createMatch(seed === undefined ? undefined : seed >>> 0);
    try {
      await this.match.whenIdle();
      for (const agent of this._possibleAgents) {
        this.adapters.set(agent, createRLAdapter(this.match.forPlayer(agent), this.options.policy));
      }
      this.resetState(this._possibleAgents);
      this.selectActor(this.match.status());
    } catch (error) {
      await this.close();
      throw error;
    }
  }

  private adapter(agent: string) {
    const adapter = this.adapters.get(agent);
    if (!adapter) throw new Error(`No active session for ${agent}`);
    return adapter;
  }

  observe(agent: string): Observation {
    return [...this.adapter(agent).observe().observation];
  }

  actionMask(agent: string): boolean[] {
    const adapter = this.adapter(agent);
    if (agent !== this._currentAgent) return new Array(this.options.policy.actionCount).fill(false);
    return [...adapter.observe().actionMask];
  }

  protected current(): PlayerObservation<View, Moves> {
    if (!this.match) throw new Error("Reset the environment before playing");
    return this.match.observe(this._currentAgent);
  }

  async step(action: ActionID): Promise<void> {
    const adapter = this.adapter(this._currentAgent);
    const frame = adapter.observe();
    if (!frame.actionMask[action]) return;
    const result = await adapter.play(frame.menuId, action);
    if (result.status !== "accepted") throw new Error(`Episode move ${result.status}`);
    // An attached RuleEngine can still be processing the committed move.
    await this.match!.whenIdle();
    this.clearStepRewards();
    const after = this.current();
    this.onStep(after);
    this.selectActor(after.status);
  }

  /** Set public infos and any intermediate rewards from the acting seat after its move. */
  protected abstract onStep(after: PlayerObservation<View, Moves>): void;

  private selectActor(status: GameStatus): void {
    if (status.phase === "playing") {
      const [first] = status.activePlayers;
      if (!this.adapters.has(first)) throw new Error("Expected an active seat in the episode roster");
      this._currentAgent = first;
      return;
    }
    // Keep the last actor for terminal reads. Count each policy's final signal once.
    for (const agent of this._possibleAgents) {
      this.addReward(agent, this.adapter(agent).observe().reward);
      this._terminations[agent] = true;
    }
  }

  async close(): Promise<void> {
    const match = this.match;
    this.match = undefined;
    this.adapters.clear();
    this._agents = [];
    this._currentAgent = "";
    if (match) {
      await match.whenIdle();
      await match.close();
    }
  }
}

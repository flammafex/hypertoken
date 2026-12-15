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
  /**
   * Encodes every seat; features default to [0, 1]. A custom reward is
   * collected from every seat after each accepted step.
   */
  readonly policy: RLPlayerOptions<View, Moves>;
  readonly seed?: number;
  /** Create a fresh match. Only this environment may advance it. */
  readonly createMatch: (seed?: number) => Promise<Episode<View, Moves>>;
}

/** Turn-based host for defined games. The first active seat answers each decision. */
export abstract class SessionAEC<View, Moves> extends AECEnvironment {
  private readonly seats = new Map<string, { adapter: PlayerAdapter<RLPlayerFrame>; frame?: RLPlayerFrame }>();
  private match?: Episode<View, Moves>;
  /** Infos stay empty until the first accepted step of an episode. */
  private stepped = false;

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
        this.seats.set(agent, { adapter: createRLAdapter(this.match.forPlayer(agent), this.options.policy) });
      }
      this.resetState(this._possibleAgents);
      this.updateTurn(this.match.status());
    } catch (error) {
      await this.close();
      throw error;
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

  protected current(): PlayerObservation<View, Moves> {
    if (!this.match) throw new Error("Reset the environment before playing");
    return this.match.observe(this._currentAgent);
  }

  async step(action: ActionID): Promise<void> {
    const frame = this.frame(this._currentAgent);
    if (!frame.actionMask[action]) return;
    const result = await this.seat(this._currentAgent).adapter.play(frame.menuId, action);
    for (const seat of this.seats.values()) seat.frame = undefined;
    if (result.status !== "accepted") throw new Error(`Episode move ${result.status}`);
    // An attached RuleEngine can still be processing the committed move.
    await this.match!.whenIdle();
    this.stepped = true;
    this.clearStepRewards();
    this.updateTurn(this.match!.status(), true);
  }

  /** Each seat's info comes from its own latest frame, computed when read. */
  protected override info(agent: string): Record<string, any> {
    return this.stepped ? { ...this.frame(agent).info } : {};
  }

  private updateTurn(status: GameStatus, stepped = false): void {
    // A custom reward can score a move for waiting seats, too. The default
    // win/draw/loss signal needs no extra projections until the game ends.
    if (status.phase === "finished" || (stepped && this.options.policy.reward)) {
      for (const agent of this._possibleAgents) {
        this.addReward(agent, this.frame(agent).reward);
      }
    }
    if (status.phase === "playing") {
      const [first] = status.activePlayers;
      if (!this.seats.has(first)) throw new Error("Expected an active seat in the episode roster");
      this._currentAgent = first;
      return;
    }
    // Keep the last actor for terminal reads.
    for (const agent of this._possibleAgents) this._terminations[agent] = true;
  }

  async close(): Promise<void> {
    const match = this.match;
    this.match = undefined;
    this.seats.clear();
    this.stepped = false;
    this._agents = [];
    this._currentAgent = "";
    if (match) {
      await match.whenIdle();
      await match.close();
    }
  }
}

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

import type { GameMove } from "../../engine/GameDefinition.js";
import type { DeepReadonly } from "../../engine/gameData.js";
import { adapterValue, indexedAdapter, type PlayerAdapter, type PlayerFrame } from "../../engine/PlayerAdapter.js";
import type { GameStatus, PlayerObservation } from "../../engine/PlayerObservation.js";
import type { PlayerSession } from "../../engine/PlayerSession.js";
import type { ActionID, StepResult } from "./Gym.js";

export interface RLPlayerOptions<View, Moves> {
  readonly observationSize: number;
  readonly actionCount: number;
  readonly encode: (source: PlayerObservation<View, Moves>) => readonly number[];
  /** Defaults to the move's index in the current menu. */
  readonly actionId?: (move: GameMove<Moves>, source: PlayerObservation<View, Moves>) => ActionID;
  /** A signal for this observation, not a running total. Defaults to terminal win/draw/loss. */
  readonly reward?: (source: PlayerObservation<View, Moves>) => number;
}

export interface RLPlayerFrame extends PlayerFrame, DeepReadonly<StepResult> {
  readonly info: Readonly<Record<string, never>>;
  readonly actionMask: readonly boolean[];
}

function terminalReward(status: GameStatus, player: string): number {
  if (status.phase === "playing" || !status.winners.length) return 0;
  return status.winners.includes(player) ? 1 : -1;
}

/** One policy's numeric view of a live match. Episode creation belongs to the host. */
export function createRLAdapter<View, Moves>(
  session: PlayerSession<View, Moves>,
  options: RLPlayerOptions<View, Moves>,
): PlayerAdapter<RLPlayerFrame> {
  const { observationSize, actionCount, encode, actionId, reward } = options;
  if (!Number.isSafeInteger(observationSize) || observationSize < 1 ||
      !Number.isSafeInteger(actionCount) || actionCount < 1) {
    throw new RangeError("Observation size and action count must be positive integers.");
  }

  return indexedAdapter(session, (source, menuId) => {
    const { player, status, legalMoves } = source;
    const features = adapterValue("RL encoding", () => encode(source));
    if (!Array.isArray(features) || features.length !== observationSize) {
      throw new TypeError(`Expected ${observationSize} observation features.`);
    }
    const observation = [...features];
    if (!observation.every(Number.isFinite)) throw new TypeError("RL features must be finite numbers.");
    const actions = new Array<GameMove<Moves> | undefined>(actionCount).fill(undefined);
    legalMoves.forEach((move, index) => {
      const id = actionId ? adapterValue("RL action ID", () => actionId(move, source)) : index;
      if (!Number.isSafeInteger(id) || id < 0 || id >= actionCount || actions[id]) {
        throw new RangeError("RL action IDs must be unique integers inside the action space.");
      }
      actions[id] = move;
    });
    const signal = reward ? adapterValue("RL reward", () => reward(source)) : terminalReward(status, player);
    if (!Number.isFinite(signal)) throw new TypeError("RL reward must be a finite number.");
    Object.freeze(observation);
    const frame = Object.freeze({
      player, menuId, observation, actionMask: Object.freeze(actions.map(Boolean)),
      reward: signal, terminated: status.phase === "finished", truncated: false, info: Object.freeze({}),
    });
    return { frame, actions };
  });
}

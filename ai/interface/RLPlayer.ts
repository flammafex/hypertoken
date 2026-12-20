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
import { isPlainObject, snapshot, type DeepReadonly } from "../../engine/gameData.js";
import { adapterValue, indexedAdapter, type PlayerAdapter, type PlayerFrame } from "../../engine/PlayerAdapter.js";
import type { PlayerObservation } from "../../engine/PlayerObservation.js";
import type { PlayerSession } from "../../engine/PlayerSession.js";
import type { ActionID, StepResult } from "./Gym.js";

/** A seat's current observation and, when available, its previous one. */
export interface RLTransition<View, Moves> {
  /**
   * The seat's observation in its previous frame, or when the adapter was
   * created. Absent in the first frame of an adapter bound with `fromStart`:
   * that frame covers everything since setup.
   */
  readonly before?: PlayerObservation<View, Moves>;
  /** The observation in the new frame. */
  readonly after: PlayerObservation<View, Moves>;
}

export interface RLBinding {
  /**
   * The host binds this adapter as its match is created. The first frame then
   * includes setup, such as a hand settled while posting the blinds.
   */
  readonly fromStart?: boolean;
}

export interface RLPlayerOptions<View, Moves> {
  readonly observationSize: number;
  readonly actionCount: number;
  readonly encode: (source: PlayerObservation<View, Moves>) => readonly number[];
  /** Defaults to the move's index in the current menu. */
  readonly actionId?: (move: GameMove<Moves>, source: PlayerObservation<View, Moves>) => ActionID;
  /** Reward earned since the previous frame. Defaults to terminalReward. */
  readonly reward?: (transition: RLTransition<View, Moves>) => number;
  /** JSON details for the frame's info, from the same transition. Defaults to an empty object. */
  readonly info?: (transition: RLTransition<View, Moves>) => Readonly<Record<string, unknown>>;
}

export interface RLPlayerFrame extends PlayerFrame, DeepReadonly<StepResult> {
  readonly info: DeepReadonly<Record<string, unknown>>;
  readonly actionMask: readonly boolean[];
}

/** +1 for a win, -1 for a loss or 0 for a draw, once, in the first frame after the match ends. */
export function terminalReward<View, Moves>({ before, after: { status, player } }: RLTransition<View, Moves>): number {
  if (before?.status.phase === "finished" || status.phase === "playing" || !status.winners.length) return 0;
  return status.winners.includes(player) ? 1 : -1;
}

const noInfo = Object.freeze({});

/** One policy's numeric view of a live match. Episode creation belongs to the host. */
export function createRLAdapter<View, Moves>(
  session: PlayerSession<View, Moves>,
  options: RLPlayerOptions<View, Moves>,
  { fromStart = false }: RLBinding = {},
): PlayerAdapter<RLPlayerFrame> {
  const project = createRLProjection(options, fromStart ? undefined : session.observe());
  return indexedAdapter(session, (source, menuId) => {
    const { actions, ...values } = project(source);
    return { frame: Object.freeze({ player: source.player, menuId, ...values }), actions };
  });
}

/** Seat-only features and slot mapping shared by live adapters and inference. */
export function createRLDecision<View, Moves>(
  options: Pick<RLPlayerOptions<View, Moves>, "observationSize" | "actionCount" | "encode" | "actionId">,
) {
  const { observationSize, actionCount, encode, actionId } = options;
  if (!Number.isSafeInteger(observationSize) || observationSize < 1 ||
      !Number.isSafeInteger(actionCount) || actionCount < 1) {
    throw new RangeError("Observation size and action count must be positive integers.");
  }
  return (source: PlayerObservation<View, Moves>) => {
    const features = adapterValue("RL encoding", () => encode(source));
    if (!Array.isArray(features) || features.length !== observationSize) {
      throw new TypeError(`Expected ${observationSize} observation features.`);
    }
    const observation = [...features];
    if (!observation.every(Number.isFinite)) throw new TypeError("RL features must be finite numbers.");
    const actions = new Array<GameMove<Moves> | undefined>(actionCount).fill(undefined);
    source.legalMoves.forEach((move, index) => {
      const id = actionId ? adapterValue("RL action ID", () => actionId(move, source)) : index;
      if (!Number.isSafeInteger(id) || id < 0 || id >= actionCount || actions[id]) {
        throw new RangeError("RL action IDs must be unique integers inside the action space.");
      }
      actions[id] = move;
    });
    return { actions, observation: Object.freeze(observation), actionMask: Object.freeze(actions.map(Boolean)) };
  };
}

/** Rewards accrue from the seat's position when the policy joins. */
export function createRLProjection<View, Moves>(
  options: RLPlayerOptions<View, Moves>, before?: PlayerObservation<View, Moves>,
) {
  const decide = createRLDecision(options);
  const { reward = terminalReward, info } = options;
  return (source: PlayerObservation<View, Moves>) => {
    const { actions, observation, actionMask } = decide(source);
    const transition = Object.freeze(before ? { before, after: source } : { after: source });
    const signal = adapterValue("RL reward", () => reward(transition));
    if (!Number.isFinite(signal)) throw new TypeError("RL reward must be a finite number.");
    const details = info ? adapterValue("RL info", () => {
      const value = info(transition);
      if (!isPlainObject(value)) throw new TypeError("RL info must be a plain object.");
      return snapshot(value, { label: "RL info" });
    }) : noInfo;
    // Advance only once the whole frame is valid, so a failed read loses nothing.
    before = source;
    return {
      actions, observation, actionMask,
      reward: signal, terminated: source.status.phase === "finished", truncated: false, info: details,
    };
  };
}

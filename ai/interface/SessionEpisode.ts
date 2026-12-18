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
import type { PlayerSession } from "../../engine/PlayerSession.js";
import type { Space } from "./Gym.js";
import type { RLPlayerOptions } from "./RLPlayer.js";

export interface Episode<View, Moves> extends GameObservations<View, Moves> {
  forPlayer(player: string): PlayerSession<View, Moves>;
  whenIdle(): Promise<void>;
  close(): Promise<void>;
}

export interface SessionOptions<View, Moves> {
  /** A fixed roster, available with the spaces before the first reset. */
  readonly players: readonly string[];
  /** Encodes every seat; features default to [0, 1]. */
  readonly policy: RLPlayerOptions<View, Moves>;
  readonly seed?: number;
  /** Create a fresh match. Only this environment may advance it. */
  readonly createMatch: (seed?: number) => Promise<Episode<View, Moves>>;
}

export function episodePlayers(players: readonly string[]): string[] {
  if (!players.length || new Set(players).size !== players.length || players.some(p => !p.trim())) {
    throw new RangeError("Expected a nonempty roster of distinct players");
  }
  return [...players];
}

export function episodeSeed(seed?: number): number | undefined {
  if (seed === undefined) return undefined;
  if (!Number.isSafeInteger(seed)) throw new TypeError("Expected an integer seed");
  return seed >>> 0;
}

export function featureSpace(size: number): Space {
  return { shape: [size], low: new Array(size).fill(0), high: new Array(size).fill(1) };
}

export async function closeEpisode<View, Moves>(match?: Episode<View, Moves>): Promise<void> {
  if (!match) return;
  try {
    await match.whenIdle();
  } finally {
    await match.close();
  }
}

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

import type { GameMove, MoveOutcome } from "./GameDefinition.js";
import type { PlayerObservation } from "./PlayerObservation.js";

/** Player-facing results exclude host diagnostics, rule names and rejection text. */
export type PlayerMoveOutcome =
  | { readonly status: "accepted" }
  | { readonly status: "rejected"; readonly code: "INVALID_PLAYER" | "ILLEGAL_MOVE" | "BUSY" | "STALE_POSITION" }
  | { readonly status: "failed" };

/** Access to a single seat on a single match. Only the host chooses the player. */
export interface PlayerSession<View, Moves> {
  readonly player: string;
  readonly observe: () => PlayerObservation<View, Moves>;
  readonly play: (move: GameMove<Moves>) => Promise<PlayerMoveOutcome>;
}

function playerOutcome(outcome: MoveOutcome): PlayerMoveOutcome {
  if (outcome.status === "accepted") return Object.freeze({ status: "accepted" });
  if (outcome.status === "failed") return Object.freeze({ status: "failed" });

  // An unlisted command should not reveal whether another seat can use it.
  const code = outcome.code === "INVALID_PLAYER" || outcome.code === "BUSY" || outcome.code === "STALE_POSITION"
    ? outcome.code : "ILLEGAL_MOVE";
  return Object.freeze({ status: "rejected", code });
}

export function bindPlayer<View, Moves>(
  player: string,
  read: (player: string) => PlayerObservation<View, Moves>,
  playChecked: (player: string, move: GameMove<Moves>) => Promise<MoveOutcome>,
): PlayerSession<View, Moves> {
  // Check the seat before handing out access. Never cache the initial view:
  // membership, turn ownership and legal moves can all change.
  read(player);
  const session: PlayerSession<View, Moves> = {
    player,
    observe() {
      try {
        return read(player);
      } catch {
        throw new Error("Player observation unavailable.");
      }
    },
    async play(move) {
      try {
        return playerOutcome(await playChecked(player, move));
      } catch {
        return Object.freeze({ status: "failed" });
      }
    },
  };
  return Object.freeze(session);
}

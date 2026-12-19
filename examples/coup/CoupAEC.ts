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

import type { GameBackend, RLPlayerOptions } from "hypertoken-monorepo";
import { SessionAEC, terminalReward } from "hypertoken-monorepo/rl";
import {
  ACTIONS, ROLES, coup, coupMoveName, playerCount, seatId,
  type CoupConfig, type CoupMove, type CoupMoves, type CoupPlayerView,
} from "./CoupGame.js";

export interface CoupAECConfig extends CoupConfig {
  backend?: GameBackend;
  seed?: number | null;
}

// The 0.9 policy has six target slots per action regardless of table size.
// The final slot is reserved: a one-card exchange only has indices 0 through 2.
const ACTION_NAMES = [
  "income", "foreign_aid", "tax", "exchange",
  ...["coup", "assassinate", "steal"].flatMap(type => Array.from({ length: 6 }, (_, i) => `${type}:${i}`)),
  "challenge", "pass", "block:duke", "block:contessa", "block:captain", "block:ambassador",
  "lose:0", "lose:1",
  "keep:0,1", "keep:0,2", "keep:0,3", "keep:1,2", "keep:1,3", "keep:2,3",
  "keep:0", "keep:1", "keep:2", "keep:3",
];
const PHASES = ["action", "challenge", "block", "block_challenge", "lose_influence", "exchange"];

export function coupActionId(move: CoupMove): number {
  return ACTION_NAMES.indexOf(coupMoveName(move));
}

function alive(view: { readonly myCards: readonly { readonly revealed: boolean }[] }): boolean {
  return view.myCards.some(card => !card.revealed);
}

/** The same fixed encoding and rewards serve a single RL seat and an entire episode. */
export function coupRL(): RLPlayerOptions<CoupPlayerView, CoupMoves> {
  return {
    actionCount: ACTION_NAMES.length,
    actionId: coupActionId,
    observationSize: 120,
    // Losing your last card costs 0.5 while play continues. The final result replaces it.
    reward(transition) {
      const { before, after } = transition;
      if (after.status.phase === "finished") return terminalReward(transition);
      // Every seat starts with influence, including in a first frame without a predecessor.
      return (!before || alive(before.view)) && !alive(after.view) ? -0.5 : 0;
    },
    info: ({ after: { view } }) => ({ phase: view.phase, coins: view.myCoins, alive: alive(view), lastAction: view.lastAction }),
    encode({ view }) {
      const features: number[] = [];
      function oneHot(values: readonly string[], selected?: string) {
        for (const value of values) features.push(Number(value === selected));
      }
      for (const card of view.myCards) {
        oneHot(ROLES, card.role);
        features.push(Number(card.revealed));
      }
      features.push(Math.min(1, view.myCoins / 12));
      for (let i = 0; i < 5; i++) {
        const other = view.otherPlayers[i];
        features.push(Math.min(1, (other?.coins ?? 0) / 12), (other?.cardCount ?? 0) / 2);
        oneHot(ROLES, other?.revealedCards[0]);
        oneHot(ROLES, other?.revealedCards[1]);
      }
      oneHot(PHASES, view.phase);
      for (let i = 0; i < 6; i++) features.push(Number(i === view.currentPlayer));
      const { pendingAction, pendingBlock } = view;
      oneHot(ACTIONS, pendingAction?.type);
      features.push((pendingAction?.player ?? 0) / 6, ((pendingAction?.target ?? -1) + 1) / 6);
      oneHot(ROLES, pendingBlock?.claimedRole);
      features.push((pendingBlock?.player ?? 0) / 6);
      for (let i = 0; i < 4; i++) oneHot(ROLES, view.exchangeOptions?.[i]);
      return features;
    },
  };
}

export class CoupAEC extends SessionAEC<CoupPlayerView, CoupMoves> {
  constructor(config: CoupAECConfig = {}) {
    const { backend = "memory" } = config;
    const numPlayers = playerCount(config);
    super({
      players: Array.from({ length: numPlayers }, (_, i) => seatId(i)),
      seed: config.seed ?? undefined,
      policy: coupRL(),
      createMatch: seed => coup.create({ numPlayers }, { seed, backend }),
    });
  }

  render(): void {
    const { phase, currentPlayer, lastAction } = this.current().view;
    console.info(`Player ${currentPlayer} — ${phase}`, lastAction ?? "");
  }

  getActionNames(): string[] {
    return [...ACTION_NAMES];
  }
}

export default CoupAEC;

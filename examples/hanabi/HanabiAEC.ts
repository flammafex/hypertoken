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

import type { GameBackend, PlayerObservation, RLPlayerOptions } from "hypertoken-monorepo";
import { SessionAEC } from "hypertoken-monorepo/rl";
import {
  CARD_COUNTS, COLORS, NUMBERS, hanabi, hanabiConfig, seatId,
  type HanabiConfig, type HanabiMove, type HanabiMoves, type HanabiPlayerView,
} from "./HanabiGame.js";

export interface HanabiAECConfig extends HanabiConfig {
  backend?: GameBackend;
  seed?: number | null;
}

type Seat = PlayerObservation<HanabiPlayerView, HanabiMoves>;

/** Hint slots omit the acting seat. A shorter hand never renumbers a slot. */
export function hanabiActionId(move: HanabiMove, { view }: Seat): number {
  const others = view.otherHands.length;
  const { handSize } = hanabiConfig({ numPlayers: others + 1 });
  if (move.type === "play") return move.payload.cardIndex;
  if (move.type === "discard") return handSize + move.payload.cardIndex;
  const { targetPlayer, hintType, value } = move.payload;
  const target = view.otherHands.findIndex(hand => hand.playerIndex === targetPlayer);
  return 2 * handSize + (hintType === "color"
    ? target * COLORS.length + COLORS.indexOf(value)
    : others * COLORS.length + target * NUMBERS.length + NUMBERS.indexOf(value));
}

/** The 0.9 feature order and policy slots, computed solely from one seat. */
export function hanabiRL(config: HanabiConfig = {}): RLPlayerOptions<HanabiPlayerView, HanabiMoves> {
  const { numPlayers, handSize } = hanabiConfig(config);
  return {
    actionCount: 2 * handSize + (numPlayers - 1) * 10,
    actionId: hanabiActionId,
    observationSize: handSize * numPlayers * 10 + 30 + 9 + 4 + 1 + numPlayers + 25,
    // Every seat earns each point, including points scored while it waits.
    reward: ({ before, after }) => after.view.score - (before?.view.score ?? 0),
    info: ({ after: { view } }) => ({
      score: view.score, infoTokens: view.infoTokens, lifeTokens: view.lifeTokens,
      lastAction: view.lastAction, lastResult: view.lastActionResult,
    }),
    encode({ view }) {
      const features: number[] = [];
      for (let i = 0; i < handSize; i++) {
        const known = view.myKnowledge[i];
        for (const color of COLORS) {
          features.push(!known ? 0 : known.color === color ? 1 : known.notColors.includes(color) ? 0 : 0.2);
        }
        for (const n of NUMBERS) {
          features.push(!known ? 0 : known.number === n ? 1 : known.notNumbers.includes(n) ? 0 : 0.2);
        }
      }
      for (const { cards } of view.otherHands) {
        for (let i = 0; i < handSize; i++) {
          for (const color of COLORS) features.push(Number(cards[i]?.color === color));
          for (const n of NUMBERS) features.push(Number(cards[i]?.number === n));
        }
      }
      function oneHot(size: number, value: number) {
        for (let i = 0; i < size; i++) features.push(Number(value === i));
      }
      for (const color of COLORS) oneHot(6, view.fireworks[color]);
      oneHot(9, view.infoTokens);
      oneHot(4, view.lifeTokens);
      features.push(view.deckSize / 50);
      oneHot(numPlayers, view.currentPlayer);
      const counts = new Array<number>(25).fill(0);
      for (const card of view.discardPile) counts[COLORS.indexOf(card.color) * 5 + card.number - 1]++;
      for (const [i, count] of counts.entries()) features.push(count / CARD_COUNTS[NUMBERS[i % 5]]);
      return features;
    },
  };
}

export class HanabiAEC extends SessionAEC<HanabiPlayerView, HanabiMoves> {
  constructor(config: HanabiAECConfig = {}) {
    const { backend = "memory" } = config;
    const { numPlayers } = hanabiConfig(config);
    super({
      players: Array.from({ length: numPlayers }, (_, i) => seatId(i)),
      seed: config.seed ?? undefined,
      policy: hanabiRL({ numPlayers }),
      createMatch: seed => hanabi.create({ numPlayers }, { seed, backend }),
    });
  }

  render(): void {
    const { currentPlayer, score, infoTokens, lifeTokens, lastActionResult } = this.current().view;
    console.info(`Player ${currentPlayer} — score ${score}, hints ${infoTokens}, lives ${lifeTokens}`, lastActionResult ?? "");
  }

  getActionNames(): string[] {
    const numPlayers = this._possibleAgents.length;
    const { handSize } = hanabiConfig({ numPlayers });
    const targets = Array.from({ length: numPlayers - 1 }, (_, i) => `Hint P${i}`);
    return [
      ...Array.from({ length: handSize }, (_, i) => `Play ${i + 1}`),
      ...Array.from({ length: handSize }, (_, i) => `Discard ${i + 1}`),
      ...targets.flatMap(name => COLORS.map(color => `${name} ${color}`)),
      ...targets.flatMap(name => NUMBERS.map(n => `${name} #${n}`)),
    ];
  }

  getScore(): number { return this.current().view.score; }
  getInfoTokens(): number { return this.current().view.infoTokens; }
  getLifeTokens(): number { return this.current().view.lifeTokens; }
}

export default HanabiAEC;

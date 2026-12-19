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

import type { GameBackend } from "hypertoken-monorepo";
import { SessionGym, type RLPlayerOptions } from "hypertoken-monorepo/rl";
import { handTotal, label, rank } from "./BlackjackCards.js";
import { blackjack, type BlackjackAction, type BlackjackMoves, type BlackjackView } from "./BlackjackGame.js";

export const Actions = { HIT: 0, STAND: 1, DOUBLE: 2, SPLIT: 3, SURRENDER: 4, INSURANCE: 5 } as const;
export type ActionType = typeof Actions[keyof typeof Actions];
export const ObsIndex = {
  HAND_VALUE: 0, DEALER_VALUE: 1, IS_SOFT: 2, DECK_PENETRATION: 3, CURRENT_BET: 4, BANKROLL: 5,
  CAN_HIT: 6, CAN_STAND: 7, CAN_DOUBLE: 8, CAN_SPLIT: 9, CAN_SURRENDER: 10, CAN_INSURANCE: 11,
  IS_SPLIT_HAND: 12, SPLIT_HAND_VALUE: 13, RUNNING_COUNT: 14, TRUE_COUNT: 15, DEALER_SHOWS_ACE: 16,
  HAND_IS_BLACKJACK: 17, NUM_CARDS_IN_HAND: 18,
} as const;

export interface BlackjackEnvConfig {
  backend?: GameBackend;
  agentName?: string;
  initialBankroll?: number;
  numDecks?: number;
  baseBet?: number;
  allowSurrender?: boolean;
  seed?: number;
}

const ids: Record<BlackjackAction, number> = {
  hit: 0, stand: 1, double: 2, split: 3, surrender: 4, insurance: 5, decline: 1,
};
const clip = (value: number) => Math.min(1, Math.max(0, value));

/** The two training interfaces intentionally have different policy layouts. */
export function blackjackRL(mode: "gym" | "aec" = "gym"): RLPlayerOptions<BlackjackView, BlackjackMoves> {
  const gym = mode === "gym";
  function slot(action: BlackjackAction) {
    if (!gym && action === "surrender") throw new Error("The five-action policy requires surrender disabled");
    return !gym && action === "insurance" ? 4 : ids[action];
  }
  return {
    actionCount: gym ? 6 : 5,
    observationSize: gym ? 19 : 7,
    actionId: move => slot(move.type),
    encode({ view, legalMoves }) {
      const p = view.me!;
      const cards = p.hands[p.current]?.cards ?? [];
      const { value, soft, blackjack } = handTotal(cards);
      const dealer = handTotal(view.dealer).value;
      const left = view.remaining / (52 * view.rules.numDecks);
      const mask = new Array<number>(gym ? 6 : 5).fill(0);
      for (const move of legalMoves) mask[slot(move.type)] = 1;
      if (!gym) return [clip(value / 30), clip(dealer / 11), +soft, mask[2], mask[3], mask[4], left];
      const finished = view.phase === "finished";
      const split = !finished && p.hands[1];
      return [
        clip(value / 30), clip(dealer / 12), +soft, left,
        finished ? 0 : clip((p.hands[0]?.bet ?? 0) / 500), clip(p.bankroll / 5000), ...mask,
        +(p.current > 0), split ? clip(handTotal(split.cards).value / 30) : 0,
        clip((view.runningCount + 20) / 40), clip((view.trueCount + 10) / 20),
        +view.dealer.some(card => rank(card) === "A"), +blackjack, clip(cards.length / 10),
      ];
    },
    reward({ before, after }) {
      const p = after.view.me!;
      if (before?.status.phase === "finished") return 0;
      if (!gym) return after.status.phase === "finished" ? p.bankroll - p.opening : 0;
      // Charge the ante on this seat's first action (or at settlement if
      // it never acts). Other players can change the view while it waits.
      if (!p.lastAction && after.status.phase === "playing") return 0;
      const previous = before?.view.me;
      return p.bankroll - (previous?.lastAction ? previous.bankroll : p.opening);
    },
    info({ after: { view } }) {
      const p = view.me!;
      const cards = p.hands[p.current]?.cards ?? [];
      if (!gym) {
        if (view.phase !== "finished") return {};
        const last = p.hands[p.hands.length - 1];
        return {
          bankroll: p.bankroll, handValue: handTotal(cards).value,
          busted: handTotal(last?.cards ?? []).busted, stood: last?.stood ?? false,
        };
      }
      const action = p.lastAction;
      return {
        hand: cards.map(rank).join(", "), bankroll: p.bankroll,
        ...(action && { action: slot(action), actionName: action[0].toUpperCase() + action.slice(1) }),
        runningCount: view.runningCount, trueCount: view.trueCount,
      };
    },
  };
}

export class BlackjackEnv extends SessionGym<BlackjackView, BlackjackMoves> {
  constructor({
    agentName = "Agent", initialBankroll = 1000, numDecks = 6, baseBet = 10,
    allowSurrender = true, seed, backend = "memory",
  }: BlackjackEnvConfig = {}) {
    super({
      player: agentName, policy: blackjackRL(), seed, invalidReward: -0.1,
      createMatch: seed => blackjack.create({
        players: [{ name: agentName, bankroll: initialBankroll, bet: baseBet }],
        numDecks, minBet: 0.5, maxBet: Math.max(500, baseBet), maxHands: 2,
        peek: "deferred", allowLateSurrender: allowSurrender,
      }, { seed, backend }),
    });
  }

  render() {
    const { view, legalMoves } = this.current();
    const p = view.me!;
    process.stdout.write(`Dealer: ${view.dealer.map(label).join(" ")} | ${p.name}: ${p.hands[p.current].cards.map(label).join(" ")} ` +
      `| Bankroll: ${p.bankroll} | Count: ${view.runningCount} | ${legalMoves.map(move => move.type).join(", ")}\n`);
  }
}

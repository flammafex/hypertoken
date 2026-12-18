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

import type { PlayerMenu } from "hypertoken-monorepo";
import type { BlackjackMoves, BlackjackView } from "./BlackjackGame.js";
import { handTotal, label } from "./BlackjackCards.js";

export type BlackjackMenu = PlayerMenu<BlackjackView, BlackjackMoves>;

function describe(cards: readonly number[]) {
  const { value, soft } = handTotal(cards);
  return `${cards.map(label).join(" ")} (${soft ? "soft " : ""}${value})`;
}

export function formatBlackjack({ view, choices }: BlackjackMenu): string {
  const lines = [
    `BLACKJACK · Round ${view.round} · ${view.phase}`,
    `Dealer: ${!view.revealed && view.rules.variant === "american" ? "[hidden] " : ""}${describe(view.dealer)}`,
  ];
  view.players.forEach((p, i) => p.hands.forEach((hand, j) => {
    const active = view.turn === i && p.current === j;
    const result = hand.result && {
      "agent-blackjack": "Blackjack!", agent: "Win", dealer: "Dealer wins", push: "Push", surrender: "Surrender",
    }[hand.result];
    lines.push(`${active ? ">" : " "} ${p.name} ${j + 1}: ${describe(hand.cards)} · bet ${hand.bet}` +
      (result ? ` · ${result} (returned ${hand.returned})` : ""));
  }));
  const me = view.me;
  if (me) {
    lines.push(`Bankroll: ${me.bankroll}` + (view.phase === "finished" ? ` · net ${me.bankroll - me.opening}` : ""));
    for (const [id, result] of Object.entries(me.sideResults)) {
      lines.push(`${id}: ${result.stake} wagered, ${result.totalReturn} returned`);
    }
  }
  if (choices.length) lines.push(choices.map(c => `${c.index}: ${c.label}`).join("  "));
  return lines.join("\n");
}

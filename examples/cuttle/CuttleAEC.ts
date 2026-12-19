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
import { cuttle, cuttleAction, seatId, type Card, type CuttleMoves, type CuttleView } from "./CuttleGame.js";

export interface CuttleAECConfig {
  backend?: GameBackend;
  seed?: number | null;
  handLimit?: number;
}

const fixed = ["draw", "pass", "scrap_seven"];
const phases = ["play", "counter", "resolve_three", "resolve_four", "resolve_seven", "resolve_nine", "complete"];
function cards(list: readonly Card[]) {
  const hot = Array(52).fill(0);
  for (const card of list) hot[card.id] = 1;
  return hot;
}

/** Classic policy layout. Card planes retain the original owner/controller filter. */
export const cuttleRL: RLPlayerOptions<CuttleView, CuttleMoves> = {
  actionCount: 500,
  observationSize: 380,
  actionId(move, { legalMoves }) {
    const id = fixed.indexOf(move.type);
    return id >= 0 ? id : fixed.length + legalMoves.filter(m => !fixed.includes(m.type)).indexOf(move);
  },
  encode({ view: { seat, players, currentPlayer, phase, scrap, deckSize } }) {
    const me = players[seat], other = players[1 - seat];
    const points = (i: number) => cards(players[i].pointCards.filter(pc => pc.controller === i).map(pc => pc.card));
    return [
      ...cards(me.hand!), ...points(seat), ...cards(me.permanents.map(p => p.card)),
      Math.min(1, other.handSize / 8), ...points(1 - seat), ...cards(other.permanents.map(p => p.card)),
      ...cards(scrap), deckSize / 52, Math.min(1, me.points / 21), me.goal / 21,
      Math.min(1, other.points / 21), other.goal / 21,
      Number(currentPlayer === 0), Number(currentPlayer === 1), ...phases.map(p => Number(p === phase)),
      Number(other.hand !== null), ...cards(other.hand ?? []),
    ];
  },
  reward(transition) {
    const { status, view: { seat, players } } = transition.after;
    if (status.phase === "finished") return terminalReward(transition);
    const me = players[seat], other = players[1 - seat];
    return (me.points / me.goal - other.points / other.goal) * 0.01;
  },
  info({ after: { view } }) {
    const { points, goal } = view.players[view.seat];
    return { points, goal, phase: view.phase, lastAction: view.lastAction };
  },
};

export class CuttleAEC extends SessionAEC<CuttleView, CuttleMoves> {
  constructor({ seed, handLimit = 8, backend = "memory" }: CuttleAECConfig = {}) {
    super({
      players: [seatId(0), seatId(1)], seed: seed ?? undefined, policy: cuttleRL,
      createMatch: next => cuttle.create({ handLimit }, { seed: next, backend }),
    });
  }

  render() {
    const { phase, lastAction, players } = this.current().view;
    console.info(phase, players.map(p => `${p.points}/${p.goal}`).join(" vs "), lastAction ?? "");
  }

  getActionNames(): Map<number, string> {
    const seat = this.current();
    const names = new Map(fixed.map((label, i) => [i, label]));
    for (const move of seat.legalMoves) names.set(cuttleRL.actionId!(move, seat), cuttleAction(move, seat.view.phase));
    return names;
  }
}

export default CuttleAEC;

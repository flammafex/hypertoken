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

import type { DeepReadonly, MoveLabel, PlayerObservation, SimulationAgent } from "hypertoken-monorepo";
import { cardName, type CuttleMoves, type CuttleView } from "./CuttleGame.js";

/** Uniform random turn decision. Peeking is optional and doesn't advance play. */
export function randomTurn({ legalMoves }: PlayerObservation<CuttleView, CuttleMoves>, next: () => number) {
  const choices = legalMoves.flatMap((move, i) => move.type === "peek" ? [] : [i]);
  return choices[Math.floor(next() * choices.length)];
}
export const cuttleBot: SimulationAgent<CuttleView, CuttleMoves> = (obs, random) => randomTurn(obs, random.next);

export const cuttleLabel: MoveLabel<CuttleView, CuttleMoves> = (move, { view }) => {
  if (move.type === "draw") return "Draw";
  if (move.type === "pass") return "Pass";
  if (move.type === "peek") return `Peek at Player ${move.payload.targetPlayer}`;
  if (!move.payload) return "Scrap the unplayable card";
  const cards = [
    ...view.players[view.seat].hand!, ...view.scrap, ...(view.sevenRevealedCards ?? []),
    ...(view.sevenDrawnCard ? [view.sevenDrawnCard] : []),
    ...view.players.flatMap(p => [
      ...p.permanents.map(perm => perm.card), ...p.pointCards.flatMap(pc => [pc.card, ...pc.attachedJacks]),
    ]),
  ];
  const name = (id: number) => cardName(cards.find(c => c.id === id)!);
  const card = name(move.payload.cardId);
  switch (move.type) {
    case "point": return `Play ${card} for points`;
    case "scuttle": return `Scuttle ${name(move.payload.targetId)} with ${card}`;
    case "oneoff": {
      const { target, targetPlayer } = move.payload;
      return `Play ${card} as a one-off` + (target ? ` on ${name(target.cardId)}`
        : targetPlayer !== undefined ? ` on Player ${targetPlayer}` : "");
    }
    case "joker": case "permanent": {
      const { targetId, destination } = move.payload;
      return `Play ${card}` + (targetId === undefined ? " as a permanent" : ` on ${name(targetId)}`) +
        (destination === undefined ? "" : ` to Player ${destination}`);
    }
    case "choose": return `Retrieve ${card} from scrap`;
    case "discard": case "five_discard": return `Discard ${card}`;
    case "counter": return `Counter with ${card}`;
    case "nine_response": return `Return the Royal with ${card}`;
    case "scrap_seven": return `Scrap ${card}`;
  }
};

export function formatCuttle(view: DeepReadonly<CuttleView>): string {
  const { variant, phase, players, seat, pendingOneOff, pendingRoyal, winner } = view;
  const points = players.flatMap(p => p.pointCards);
  const lines = [
    `Cuttle (${variant}) · Turn ${view.turnNumber} · ${phase} · Deck: ${view.deckSize}`,
    `Scrap: ${view.scrap.map(cardName).join(" ") || "empty"}`,
  ];
  for (const [i, p] of players.entries()) {
    const who = seat === i ? " (you)" : variant === "team" && seat >= 0 && seat % 2 === i % 2 ? " (partner)" : "";
    const field = points.filter(pc => pc.controller === i).map(pc => [pc.card, ...pc.attachedJacks].map(cardName).join("+"));
    const hand = p.hand ? p.hand.map(c => cardName(c) + (view.frozenCardIds.includes(c.id) ? " (frozen)" : "")).join(" ")
      : `${p.handSize} cards`;
    lines.push(`Player ${i}${who}: ${p.points}/${p.goal} points · ${field.join(" ")} · ${p.permanents.map(x => cardName(x.card)).join(" ")}`,
      `  Hand: ${hand || "empty"}`);
  }
  if (view.lastAction) lines.push(view.lastAction);
  if (pendingOneOff) lines.push(`One-off: ${cardName(pendingOneOff.card)} · ${pendingOneOff.counterChain.length} counters`);
  if (pendingRoyal) lines.push(`Royal: ${cardName(pendingRoyal.card)}`);
  if (view.sevenDrawnCard) lines.push(`Seven: ${cardName(view.sevenDrawnCard)}`);
  if (view.sevenRevealedCards) lines.push(`Seven: ${view.sevenRevealedCards.map(cardName).join(" ")}`);
  if (view.isDraw) lines.push("Draw.");
  else if (winner !== null) lines.push(view.winningTeam === null ? `Player ${winner} wins!` : `Team ${view.winningTeam} wins!`);
  return lines.join("\n");
}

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

import type { GameRandom, PlayerObservation } from "hypertoken-monorepo";
import {
  CLAIMS, COPIES_PER_ROLE, COUP_COST, seatIndex,
  type CoupMove, type CoupMoves, type CoupPlayerView, type Role,
} from "./CoupGame.js";

const STYLE = {
  cautious: { bluff: 0.12, bluffBlock: 0.05, challenge: 0.06 },
  balanced: { bluff: 0.28, bluffBlock: 0.12, challenge: 0.12 },
  bold: { bluff: 0.55, bluffBlock: 0.26, challenge: 0.20 },
};
export type CoupBotStyle = keyof typeof STYLE;
type Observation = PlayerObservation<CoupPlayerView, CoupMoves>;
type Opponent = Observation["view"]["otherPlayers"][number];
export type CoupBot = (source: Observation, random: Pick<GameRandom, "next">) => number;

function best(moves: readonly CoupMove[], score: (move: CoupMove) => number): number {
  let index = 0;
  let highest = -Infinity;
  moves.forEach((move, i) => {
    const value = score(move);
    if (value > highest) {
      highest = value;
      index = i;
    }
  });
  return index;
}

function threat(player: Opponent): number {
  return player.coins + 3 * player.cardCount + (player.coins >= COUP_COST ? 2 : 0);
}

/** A stateless simulation agent. All evidence, including earlier claims, comes from this seat. */
export function createCoupBot(style: CoupBotStyle = "balanced"): CoupBot {
  const personality = STYLE[style];
  return ({ player, view, legalMoves }, random) => {
    if (!legalMoves.length) throw new RangeError("Coup bot needs a legal choice");
    if (legalMoves.length === 1) return 0;
    const me = seatIndex(player);
    const { phase, pendingAction, pendingBlock, otherPlayers, myCards, myCoins, exchangeOptions } = view;
    const hand = myCards.filter(card => !card.revealed).map(card => card.role);
    const opponents = otherPlayers.filter(p => p.alive);
    const knownCopies = (role: Role) =>
      myCards.filter(card => card.role === role).length +
      otherPlayers.reduce((n, p) => n + p.revealedCards.filter(card => card === role).length, 0);
    const claims = new Map<number, Set<Role>>();
    for (const { player, claimedRole } of view.recentClaims) {
      if (player === me) continue;
      if (!claims.has(player)) claims.set(player, new Set());
      claims.get(player)!.add(claimedRole);
    }
    const hasClaimed = (seat: number, role: Role) => claims.get(seat)?.has(role) ?? false;
    const roleValue = (role: Role): number => {
      switch (role) {
        case "duke": return 5;
        case "assassin": return myCoins >= 3 ? 4.8 : 4;
        case "captain": return 3.7;
        case "contessa": return opponents.some(p => hasClaimed(p.playerIndex, "assassin")) ? 4.1 : 2.8;
        case "ambassador": return 2.3;
      }
    };
    const handValue = (roles: Role[]) =>
      roles.reduce((total, role) => total + roleValue(role), 0) - 3 * (roles.length - new Set(roles).size);

    if (phase === "lose_influence") {
      return best(legalMoves, move => move.type === "lose"
        ? handValue(myCards.filter((c, i) => !c.revealed && i !== move.payload.index).map(c => c.role))
        : -Infinity);
    }
    if (phase === "exchange" && exchangeOptions) {
      return best(legalMoves, move => move.type === "keep"
        ? handValue(move.payload.indices.map(i => exchangeOptions[i])) : -Infinity);
    }

    const pass = legalMoves.findIndex(move => move.type === "pass");
    if (phase === "challenge" || phase === "block_challenge") {
      const claim = (phase === "challenge" ? pendingAction : pendingBlock)!;
      const role = claim.claimedRole!;
      const copies = knownCopies(role);
      const challenge = legalMoves.findIndex(move => move.type === "challenge");
      if (copies >= COPIES_PER_ROLE) return challenge;
      const claimant = opponents.find(p => p.playerIndex === claim.player)!;
      let chance = personality.challenge + (copies === 2 ? 0.38 : copies === 1 ? 0.10 : 0);
      if (claimant.cardCount === 1) chance += 0.05;
      if ((claims.get(claim.player)?.size ?? 0) > claimant.cardCount) chance += 0.08;
      if (hasClaimed(claim.player, role)) chance -= copies < 2 ? 0.06 : 0.02;
      if (pendingAction?.target === me) chance += pendingAction.type === "assassinate" ? 0.16 : 0.08;
      else if (phase === "block_challenge" && pendingAction?.player === me) chance += 0.06;
      return random.next() < chance ? challenge : pass;
    }
    if (phase === "block") {
      const honest = legalMoves.findIndex(m => m.type === "block" && hand.includes(m.payload.role));
      if (honest >= 0) return honest;
      const possible = legalMoves.flatMap((m, i) =>
        m.type === "block" && knownCopies(m.payload.role) < COPIES_PER_ROLE ? [i] : []);
      let chance = personality.bluffBlock;
      if (pendingAction?.type === "assassinate") chance = hand.length === 1 ? 1 : chance + 0.30;
      if (pendingAction?.type === "foreign_aid") chance *= 0.5;
      return possible.length && random.next() < chance ? possible[Math.floor(random.next() * possible.length)] : pass;
    }

    const targetOf = (seat: number) => opponents.find(p => p.playerIndex === seat)!;
    if (myCoins >= COUP_COST) {
      return best(legalMoves, move => move.type === "coup" ? threat(targetOf(move.payload.target)) : -Infinity);
    }
    const likelyBlock = (p: Opponent, role: Role) =>
      knownCopies(role) < COPIES_PER_ROLE && hasClaimed(p.playerIndex, role);
    // One bluff roll per turn, independent of the number of targets.
    const bluff = random.next() < personality.bluff;
    return best(legalMoves, move => {
      const role = move.type === "tax" || move.type === "exchange" || move.type === "steal" || move.type === "assassinate"
        ? CLAIMS[move.type] : undefined;
      const dishonest = role !== undefined && !hand.includes(role);
      if (dishonest && (!bluff || knownCopies(role) >= COPIES_PER_ROLE)) return -Infinity;
      let value: number;
      switch (move.type) {
        case "income": value = 1.7; break;
        case "foreign_aid": value = opponents.some(p => likelyBlock(p, "duke")) ? 1.3 : 2.5; break;
        case "tax": value = 4; break;
        case "steal": {
          const target = targetOf(move.payload.target);
          value = 0.9 + Math.min(2, target.coins) + 0.15 * threat(target);
          if (likelyBlock(target, "captain") || likelyBlock(target, "ambassador")) value -= 1.6;
          break;
        }
        case "assassinate": {
          const target = targetOf(move.payload.target);
          value = 4.8 + 0.13 * threat(target) + (target.cardCount === 1 ? 1 : 0);
          if (likelyBlock(target, "contessa")) value -= 3.2;
          break;
        }
        case "exchange":
          value = 1.4 + Math.max(0, 4.5 * hand.length - handValue(hand)) * 0.35;
          break;
        default: return -Infinity;
      }
      if (dishonest) value -= 1 + 0.4 * knownCopies(role);
      return value + random.next() * 0.8;
    });
  };
}

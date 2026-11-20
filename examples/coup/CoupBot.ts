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

import { mulberry32 } from "../../core/random.js";
import type { CoupGame, Role } from "./CoupGame.js";

type Observation = ReturnType<CoupGame["getObservation"]>;
type Opponent = Observation["otherPlayers"][number];

export type CoupBotStyle = "cautious" | "balanced" | "bold";

export interface CoupPublicEvent {
  player: number;
  action: string; // Public action as passed to CoupGame.action(), e.g. "steal:2".
}

export interface CoupBot {
  readonly style: CoupBotStyle;
  /** Pick a legal action using only a detached seat observation and public events (no keep/lose indices). */
  chooseAction(observation: Observation, validActions: string[], publicLog: CoupPublicEvent[], botIndex: number): string;
}

const COPIES_PER_ROLE = 3;
const COUP_COST = 7;
const STYLE = {
  cautious: { bluff: 0.12, bluffBlock: 0.05, challenge: 0.06 },
  balanced: { bluff: 0.28, bluffBlock: 0.12, challenge: 0.12 },
  bold: { bluff: 0.55, bluffBlock: 0.26, challenge: 0.20 },
};

function claimedRole(action?: string, param?: string): Role | undefined {
  switch (action) {
    case "tax": return "duke";
    case "assassinate": return "assassin";
    case "steal": return "captain";
    case "exchange": return "ambassador";
    case "block":
      if (param === "duke" || param === "contessa" || param === "captain" || param === "ambassador") {
        return param;
      }
  }
}

function rememberClaims(log: CoupPublicEvent[], botIndex: number, ignoreLast: boolean): Map<number, Set<Role>> {
  const claims = new Map<number, Set<Role>>();
  // Claims are hints, not proof; old ones may be obsolete after a loss, defence, or exchange.
  const end = log.length - Number(ignoreLast);
  for (let i = Math.max(0, end - 30); i < end; i++) {
    const { player, action } = log[i];
    if (player === botIndex) continue;
    const [verb, param] = action.split(":");
    const role = claimedRole(verb, param);
    if (!role) continue;
    let roles = claims.get(player);
    if (!roles) {
      roles = new Set();
      claims.set(player, roles);
    }
    roles.add(role);
  }
  return claims;
}

function bestAction(actions: string[], score: (action: string) => number): string {
  let best = actions[0];
  let bestScore = score(best);
  for (const action of actions.slice(1)) {
    const value = score(action);
    if (value > bestScore) {
      best = action;
      bestScore = value;
    }
  }
  return best;
}

function threat(player: Opponent): number {
  return player.coins + 3 * player.cardCount + (player.coins >= COUP_COST ? 2 : 0);
}

export function createCoupBot(options?: { style?: CoupBotStyle; seed?: number }): CoupBot {
  const style = options?.style ?? "balanced";
  const personality = STYLE[style];
  const random = mulberry32(options?.seed ?? Date.now());

  return {
    style,
    chooseAction(observation, validActions, publicLog, botIndex) {
      if (validActions.length === 0) throw new RangeError("CoupBot needs at least one valid action");
      if (validActions.length === 1) return validActions[0];

      const { phase, pendingAction, pendingBlock, otherPlayers, myCards, myCoins, exchangeOptions } = observation;
      const hand = myCards.filter(card => !card.revealed).map(card => card.role);
      const knownCopies = (role: Role) =>
        myCards.filter(card => card.role === role).length +
        otherPlayers.reduce((count, player) => count + player.revealedCards.filter(card => card === role).length, 0);
      const opponents = otherPlayers.filter(player => player.alive);
      const claim = phase === "block_challenge" ? pendingBlock : phase === "challenge" ? pendingAction : null;
      const latest = publicLog[publicLog.length - 1];
      const [latestVerb, latestParam] = latest?.action.split(":") ?? [];
      const claims = rememberClaims(publicLog, botIndex, !!claim && latest?.player === claim.player &&
        claimedRole(latestVerb, latestParam) === claim.claimedRole);
      const hasClaimed = (player: number, role: Role) => claims.get(player)?.has(role) ?? false;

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
        return bestAction(validActions, action => {
          const removed = Number(action.split(":")[1]);
          return handValue(myCards.filter((card, i) => i !== removed && !card.revealed).map(card => card.role));
        });
      }

      if (phase === "exchange" && exchangeOptions) {
        return bestAction(validActions, action => {
          const indices = action.split(":")[1].split(",").map(Number);
          return handValue(indices.map(i => exchangeOptions[i]));
        });
      }

      if (phase === "challenge" || phase === "block_challenge") {
        if (claim?.claimedRole && validActions.includes("challenge")) {
          const role = claim.claimedRole;
          const copies = knownCopies(role);
          if (copies >= COPIES_PER_ROLE) return "challenge";
          const claimant = opponents.find(player => player.playerIndex === claim.player);
          const roleClaims = claims.get(claim.player);
          let chance = personality.challenge + (copies === 2 ? 0.38 : copies === 1 ? 0.10 : 0);
          if (claimant?.cardCount === 1) chance += 0.05;
          if (claimant && (roleClaims?.size ?? 0) > claimant.cardCount) chance += 0.08;
          if (hasClaimed(claim.player, role)) chance -= copies < 2 ? 0.06 : 0.02;
          if (pendingAction?.target === botIndex) {
            chance += pendingAction.type === "assassinate" ? 0.16 : 0.08;
          } else if (phase === "block_challenge" && pendingAction?.player === botIndex) {
            chance += 0.06;
          }
          if (random() < chance) return "challenge";
        }
        return validActions.includes("pass") ? "pass" : validActions[0];
      }

      if (phase === "block") {
        const blocks = validActions.filter(action => action.startsWith("block:"));
        const honest = blocks.find(action => {
          const role = claimedRole("block", action.split(":")[1]);
          return role && hand.includes(role);
        });
        if (honest) return honest;

        const possible = blocks.filter(action => {
          const role = claimedRole("block", action.split(":")[1]);
          return role && knownCopies(role) < COPIES_PER_ROLE;
        });
        if (possible.length) {
          const assassination = pendingAction?.type === "assassinate";
          let chance = personality.bluffBlock;
          if (assassination) chance = hand.length === 1 ? 1 : chance + 0.30;
          if (pendingAction?.type === "foreign_aid") chance *= 0.5;
          if (random() < chance) return possible[Math.floor(random() * possible.length)];
        }
        return validActions.includes("pass") ? "pass" : validActions[0];
      }

      if (phase === "action") {
        const targetOf = (param?: string) => opponents.find(player => player.playerIndex === Number(param));
        const coups = validActions.filter(action => action.startsWith("coup:"));
        if (myCoins >= COUP_COST && coups.length) {
          return bestAction(coups, action => {
            const target = targetOf(action.split(":")[1]);
            return target ? threat(target) : 0;
          });
        }

        // Roll once per turn so being able to bluff against more targets doesn't make it more likely.
        const bluff = random() < personality.bluff;
        return bestAction(validActions, action => {
          const [verb, param] = action.split(":");
          const role = claimedRole(verb, param);
          const dishonest = role !== undefined && !hand.includes(role);
          if (dishonest && (!bluff || knownCopies(role) >= COPIES_PER_ROLE)) return -Infinity;
          const target = targetOf(param);
          const likelyBlock = (player: Opponent, blockRole: Role) =>
            knownCopies(blockRole) < COPIES_PER_ROLE && hasClaimed(player.playerIndex, blockRole);

          let value: number;
          switch (verb) {
            case "income": value = 1.7; break;
            case "foreign_aid": value = opponents.some(p => likelyBlock(p, "duke")) ? 1.3 : 2.5; break;
            case "tax": value = 4.0; break;
            case "steal":
              if (!target) return -Infinity;
              value = 0.9 + Math.min(2, target.coins) + 0.15 * threat(target);
              if (likelyBlock(target, "captain") || likelyBlock(target, "ambassador")) value -= 1.6;
              break;
            case "assassinate":
              if (!target) return -Infinity;
              value = 4.8 + 0.13 * threat(target) + (target.cardCount === 1 ? 1.0 : 0);
              if (likelyBlock(target, "contessa")) value -= 3.2;
              break;
            case "exchange":
              value = 1.4 + Math.max(0, 4.5 * hand.length - handValue(hand)) * 0.35;
              break;
            default: return -Infinity;
          }
          if (dishonest) value -= 1.0 + 0.4 * knownCopies(role);
          return value + random() * 0.8;
        });
      }

      return validActions[0];
    },
  };
}

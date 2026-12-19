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

import type { DeepReadonly, GameBackend, RLPlayerOptions, RLTransition } from "hypertoken-monorepo";
import { SessionAEC } from "hypertoken-monorepo/rl";
import { mulberry32 } from "hypertoken-monorepo/engine";
import { extractFeatures, getFeatureNames } from "./HandFeatures.js";
import {
  POKER_ACTIONS, poker, pokerActionId, pokerConfig,
  type PokerConfig, type PokerMoves, type PokerPlayerView,
} from "./PokerGame.js";
import { RewardShaper, type RewardShapingConfig, type ShapedReward } from "./RewardShaping.js";

export interface PokerAECConfig extends Omit<PokerConfig, "stacks" | "dealer" | "handNumber"> {
  backend?: GameBackend;
  /** Default reset seed. */
  seed?: number | null;
  /** Hand-strength, draw and board features instead of the 20 basic values. */
  richObservations?: boolean;
  /** Add shaped rewards during and at the end of each hand. */
  rewardShaping?: RewardShapingConfig | boolean;
}

const BASIC_FEATURES = [
  "hole_card1_rank", "hole_card1_suit", "hole_card2_rank", "hole_card2_suit",
  "comm1_rank", "comm1_suit", "comm2_rank", "comm2_suit", "comm3_rank", "comm3_suit",
  "comm4_rank", "comm4_suit", "comm5_rank", "comm5_suit",
  "pot_size", "my_chips", "opp_chips", "to_call", "phase", "position",
];
const RANKS = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"];
const SUITS = ["hearts", "diamonds", "clubs", "spades"];
const PHASES = ["preflop", "flop", "turn", "river", "showdown", "complete"];

/** The previous game's 20 normalized values for one seat. */
function basicFeatures(view: DeepReadonly<PokerPlayerView>): number[] {
  const cards = (list: readonly { rank: string; suit: string }[], count: number) =>
    Array.from({ length: count }, (_, i) => list[i]).flatMap(card => card
      ? [(RANKS.indexOf(card.rank) + 1) / 13, (SUITS.indexOf(card.suit) + 1) / 4] : [0, 0]);
  const stack = view.startingChips;
  return [
    ...cards(view.holeCards, 2), ...cards(view.communityCards, 5),
    Math.min(view.pot / (stack * 2), 1),
    Math.min(view.player.chips / stack, 1),
    Math.min(view.opponent.chips / stack, 1),
    Math.min(view.toCall / stack, 1),
    PHASES.indexOf(view.phase) / 5,
    view.dealer === view.player.name ? 1 : 0,
  ];
}

/** Chips won or lost in this hand, including the blinds. */
function handResult(view: DeepReadonly<PokerPlayerView>): number {
  return (view.payouts[view.player.name] ?? 0) - view.player.committed;
}

const unshaped: ShapedReward = {
  baseReward: 0, shapedReward: 0, components: { foldSavings: 0, potEquity: 0, actionQuality: 0, aggressionBonus: 0 },
};

/**
 * One seat's shaped reward for a transition: the acting seat during a hand,
 * and both seats at the end. A hand settled during setup is not shaped.
 */
function shapedReward(shaper: RewardShaper | null, { before, after }: RLTransition<PokerPlayerView, PokerMoves>): ShapedReward {
  const { view } = after;
  const me = view.player.name;
  const finished = after.status.phase === "finished";
  // A late join starts at the current position. In particular the big blind
  // can check preflop and immediately be on turn again on the flop.
  if (before?.view.phase === view.phase && before.view.actionsThisRound === view.actionsThisRound) return unshaped;
  const base = finished ? handResult(view) : 0;
  if (!shaper || !before) return { ...unshaped, baseReward: base, shapedReward: base };
  // Score the price and board the seat faced. An opponent ending the hand
  // settles our potential, but must not score our previous bet a second time.
  const action = before.view.currentPlayer === me && view.lastAction?.player === me
    ? view.lastAction.move.type : null;
  if (!finished && !action) return unshaped;
  return shaper.computeReward({ before: before.view, after: view, action }, base);
}

/** The same encoding, action IDs and rewards for one seat or a full episode. */
export function pokerRL(config: PokerAECConfig = {}): RLPlayerOptions<PokerPlayerView, PokerMoves> {
  const { actionMode } = pokerConfig(config);
  const rich = config.richObservations;
  const shaping = config.rewardShaping === true ? {} : config.rewardShaping || null;
  const shaper = shaping ? new RewardShaper(shaping) : null;
  return {
    observationSize: rich ? getFeatureNames().length : BASIC_FEATURES.length,
    actionCount: POKER_ACTIONS[actionMode].length,
    actionId: move => pokerActionId(actionMode, move),
    encode({ view }) {
      if (view.actionMode !== actionMode) throw new RangeError("Poker policy and table need the same action layout");
      return rich ? extractFeatures(view).features : basicFeatures(view);
    },
    reward: transition => shapedReward(shaper, transition).shapedReward,
    info(transition) {
      const { view, status } = transition.after;
      if (status.phase !== "finished") return {};
      return {
        chips: view.player.chips, winner: view.winner === view.player.name, winningHand: view.winningHand,
        // Without shaping the breakdown stays at zero, as before.
        folded: view.player.folded, shapedReward: shaper ? shapedReward(shaper, transition) : unshaped,
      };
    },
  };
}

/**
 * One fresh hand per episode. A seed decides the deck and which seat has the
 * button, as before; rewards are the chips won or lost, optionally shaped.
 */
export class PokerAEC extends SessionAEC<PokerPlayerView, PokerMoves> {
  private readonly config: PokerAECConfig;

  constructor(config: PokerAECConfig = {}) {
    const { playerNames } = pokerConfig(config);
    const { seed, backend = "memory", richObservations, rewardShaping, ...table } = config;
    super({
      players: playerNames,
      seed: seed ?? undefined,
      policy: pokerRL(config),
      createMatch(next) {
        const handSeed = next ?? Math.floor(Math.random() * 2 ** 32);
        // The seat draw and deck each start at the first word of the same seed.
        const order = mulberry32(handSeed)() < 0.5 ? [...playerNames].reverse() : playerNames;
        return poker.create({ ...table, playerNames: order }, { seed: handSeed, backend });
      },
    });
    this.config = { ...config };
  }

  render(): void {
    const { phase, pot, communityCards, player, opponent } = this.current().view;
    const board = communityCards.map(card => `${card.rank}${card.suit[0]}`).join(" ");
    console.info(`${phase} — pot ${pot} [${board}] ${player.name}: ${player.chips}, ${opponent.name}: ${opponent.chips}`);
  }

  getActionNames(): string[] {
    return POKER_ACTIONS[this.config.extendedActions ? "extended" : "basic"].map(action => action.label);
  }

  getFeatureNames(): string[] {
    return this.config.richObservations ? getFeatureNames() : [...BASIC_FEATURES];
  }

  getPotSize(): number {
    return this.current().view.pot;
  }

  getPhase(): string {
    return this.current().view.phase;
  }

  getChips(agent: string): number {
    return this.current(agent).view.player.chips;
  }

  /** All self-play context comes from one projection of the acting seat. */
  getPolicyInfo() {
    const { phase, pot, player, opponent } = this.current().view;
    return { agentName: player.name, phase, pot, myChips: player.chips, oppChips: opponent.chips };
  }

  /** The breakdown reported with the final reward, or null during a hand. */
  getShapedReward(agent: string): ShapedReward | null {
    return (this.infos()[agent]?.shapedReward as ShapedReward | undefined) ?? null;
  }

  hasRewardShaping(): boolean {
    return Boolean(this.config.rewardShaping);
  }
}

export default PokerAEC;

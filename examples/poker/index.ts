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

/**
 * HyperToken Poker Module
 *
 * Heads-up Hold'em for human play, simulation, replay and training.
 */

export { type Card, type HandRank, tokenToCard, getRankValue, evaluateHand, compareHands, getHandName, formatCard, formatCards } from "./HandEvaluator.js";
export {
  poker, nextPokerHand, pokerConfig, pokerMove, pokerActionId, pokerActionMask, pokerActionOptions,
  raiseIncrement, POKER_ACTIONS, BASIC_ACTIONS, EXTENDED_ACTIONS,
} from "./PokerGame.js";
export type {
  PokerActionDescription, PokerActionKind, PokerActionMode, PokerActionOption, PokerConfig,
  PokerHandState, PokerMatch, PokerMove, PokerMoves, PokerPhase, PokerPlayerView,
  PokerSeatView, PlayerState, PotFraction,
} from "./PokerGame.js";
export { choosePokerAction, createPokerBot, type PokerBot, type PokerBotStyle } from "./PokerBot.js";
export { PokerAEC, pokerRL, type PokerAECConfig } from "./PokerAEC.js";
export { extractFeatures, getFeatureNames, type RichObservation } from "./HandFeatures.js";
export {
  RewardShaper,
  type RewardShapingConfig,
  type RewardContext,
  type ShapedReward,
  createRewardShaper,
  normalizeReward,
} from "./RewardShaping.js";
export {
  SelfPlayManager,
  type SelfPlayConfig,
  type SelfPlayStats,
  type MatchResult,
  type PolicyFunction,
  type PolicyInfo,
  randomPolicy,
  callStationPolicy,
  aggressivePolicy,
  tagPolicy,
  createModelPolicy,
  evaluatePolicies,
} from "./SelfPlay.js";
export {
  VectorizedPoker,
  type VectorizedPokerConfig,
  type BatchStepResult,
  type DualBatchStepResult,
  type EnvStepResult,
  makeVectorizedPoker,
  flattenObservations,
  reshapeObservations,
  sampleRandomActions,
} from "./VectorizedPoker.js";

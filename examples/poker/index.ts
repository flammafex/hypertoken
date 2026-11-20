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
 * Heads-up No-Limit Texas Hold'em for reinforcement learning.
 */

export { Card, HandRank, tokenToCard, getRankValue, evaluateHand, compareHands, getHandName, formatCard, formatCards } from "./HandEvaluator.js";
export { PokerGame, PokerGameState, PlayerState, PokerPhase, PokerConfig, BASIC_ACTIONS, EXTENDED_ACTIONS, BASIC_ACTION_NAMES, EXTENDED_ACTION_NAMES } from "./PokerGame.js";
export type { PokerGameSnapshot } from "./PokerGame.js";
export { buildPlayerView, createPokerBot, POKER_ACTIONS } from "./PokerBot.js";
export type {
  PokerActionDescription, PokerActionKind, PokerActionMode, PokerActionOption,
  PokerBot, PokerBotStyle, PokerPlayerView, PokerSeatView,
} from "./PokerBot.js";
export { PokerAEC, PokerAECConfig, ACTION_FOLD, ACTION_CHECK, ACTION_CALL, ACTION_RAISE_HALF, ACTION_RAISE_POT, ACTION_ALL_IN } from "./PokerAEC.js";
export { extractFeatures, getFeatureNames, RichObservation } from "./HandFeatures.js";
export {
  RewardShaper,
  RewardShapingConfig,
  RewardContext,
  ShapedReward,
  createRewardShaper,
  normalizeReward,
} from "./RewardShaping.js";
export {
  SelfPlayManager,
  SelfPlayConfig,
  SelfPlayStats,
  MatchResult,
  PolicyFunction,
  PolicyInfo,
  randomPolicy,
  callStationPolicy,
  aggressivePolicy,
  tagPolicy,
  createModelPolicy,
  evaluatePolicies,
} from "./SelfPlay.js";
export {
  VectorizedPoker,
  VectorizedPokerConfig,
  BatchStepResult,
  DualBatchStepResult,
  EnvStepResult,
  makeVectorizedPoker,
  flattenObservations,
  reshapeObservations,
  sampleRandomActions,
} from "./VectorizedPoker.js";

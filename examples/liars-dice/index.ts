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
 * HyperToken Liar's Dice Module
 *
 * Bluffing dice game for multi-agent RL research on deception and bidding.
 */

export {
  LiarsDiceGame,
  type LiarsDiceConfig,
  type LiarsDiceGameState,
  type Bid,
  type PlayerState,
  type LiarsDiceRoundReveal,
  getActionSpaceSize,
  encodeBid,
  decodeBid,
} from "./LiarsDiceGame.js";

export { LiarsDiceAEC, type LiarsDiceAECConfig } from "./LiarsDiceAEC.js";
export {
  LIARS_DICE_ACTIONS,
  LIARS_DICE_RULES,
  buildPlayerView,
  createLiarsDiceBot,
  formatBidAction,
  parseLiarsDiceAction,
  type LiarsDiceAction,
  type LiarsDiceBidAction,
  type LiarsDiceBidFace,
  type LiarsDiceBot,
  type LiarsDiceBotStyle,
  type LiarsDicePlayerView,
  type ParsedLiarsDiceAction,
} from "./LiarsDiceBot.js";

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
 * HyperToken Coup Module
 *
 * Bluffing card game for multi-agent RL research on deception.
 */

export {
  coup,
  coupMoveName,
  seatId,
  type CoupConfig,
  type CoupGameState,
  type CoupCard,
  type CoupMatch,
  type CoupMove,
  type CoupMoves,
  type CoupPlayerView,
  type PlayerState,
  type GamePhase,
  type PendingAction,
  ROLES,
  ACTIONS,
  type Role,
  type ActionType,
} from "./CoupGame.js";

export { createCoupBot, type CoupBot, type CoupBotStyle } from "./CoupBot.js";
export { CoupAEC, coupActionId, coupRL, type CoupAECConfig } from "./CoupAEC.js";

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

export { defineGame } from "../engine/GameDefinition.js";
export type { DeepReadonly } from "../engine/gameData.js";
export type {
  CompiledGame,
  GameBackend,
  GameCreateOptions,
  GameDefinition,
  GameEpisode,
  GameInstance,
  GameMove,
  GameObservations,
  GameRule,
  GameSetupContext,
  GameSnapshot,
  MoveContext,
  MoveDefinition,
  MoveOutcome,
  MoveRejectionCode,
  MoveValidationContext,
} from "../engine/GameDefinition.js";
export type { GameRandom } from "../engine/GameRandom.js";
export { simulateBatch, simulateMatch } from "../engine/GameSimulation.js";
export type {
  SimulationAgent, SimulationBatchOptions, SimulationBatchResult, SimulationBatchSummary,
  SimulationCase, SimulationOptions, SimulationResult,
} from "../engine/GameSimulation.js";
export { GameReplayDivergenceError } from "../engine/GameRecord.js";
export type { GameReplayDebugger } from "../engine/GameReplay.js";
export type {
  GameDecision,
  GameRecord,
  GameRecordValue,
  GameReplayCheckpoint,
  GameReplayComponent,
  RecordedGameDecision,
} from "../engine/GameRecord.js";
export type { GameStatus, ObservationDefinition, PlayerObservation } from "../engine/PlayerObservation.js";
export type { PlayerMoveOutcome, PlayerSession } from "../engine/PlayerSession.js";
export {
  createHumanAdapter,
  type MoveLabel,
  type PlayerAdapter,
  type PlayerFrame,
  type PlayerMenu,
} from "../engine/PlayerAdapter.js";
export { createMcpAdapter, type McpAdapter, type McpObserveResult, type McpPlayResult } from "../mcp/PlayerTools.js";
export {
  createRLAdapter, type RLBinding, type RLPlayerFrame, type RLPlayerOptions, type RLTransition,
} from "../ai/interface/RLPlayer.js";

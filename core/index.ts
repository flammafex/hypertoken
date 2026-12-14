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
export { Token } from "./Token.js";
export { Stack as Stack } from "./Stack.js";
export { Space as Space } from "./Space.js";
export { Source as Source } from "./Source.js";
export { Chronicle as Chronicle } from "./Chronicle.js";
export { ConsensusCore } from "./ConsensusCore.js";
export {
  DEFAULT_SYNC_LIMITS,
} from "./ConsensusCore.js";
export { createSyncPeerRef } from "./SyncTransport.js";
export type {
  SyncLimits,
  ConsensusCoreOptions,
  SyncViolation,
  SyncViolationCode,
} from "./ConsensusCore.js";
export type {
  SyncPeerRef,
  SyncTransport,
} from "./SyncTransport.js";
export { Emitter } from "./events.js";
export { mulberry32, shuffleArray } from "./random.js";
export { parseTokenSetObject } from "./loaders/tokenSetLoader.js";
export { loadTokenSetJSON } from "./loaders/tokenSetLoader.js";
export { Engine } from "../engine/Engine.js";
export { defineGame } from "../engine/GameDefinition.js";
export type {
  GameCreateOptions,
  GameDefinition,
  GameInstance,
  GameMove,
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
export { createMcpAdapter } from "../mcp/PlayerTools.js";
export { createRLAdapter, type RLPlayerFrame, type RLPlayerOptions } from "../ai/interface/RLPlayer.js";
export {
  CheckpointAttestationError,
  CheckpointAttesterNotConfiguredError,
  InvalidCheckpointAttestationRequestError,
} from "../engine/CheckpointAttester.js";
export type {
  CheckpointKind,
  CheckpointAttestationRequest,
  CheckpointAttestationResult,
  CheckpointAttester,
  CheckpointAttestationErrorCode,
} from "../engine/CheckpointAttester.js";

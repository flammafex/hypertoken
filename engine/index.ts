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

export { Token } from "../core/Token.js";
export { Stack, type StackOptions } from "../core/Stack.js";
export { Space, type SpaceOptions, type SpaceEvent, type SpreadZone } from "../core/Space.js";
export { Source, type SourceOptions } from "../core/Source.js";
export { Chronicle } from "../core/Chronicle.js";
export type { IChronicle } from "../core/IChronicle.js";
export type {
  HyperTokenState, IAction, IActionPayload, IToken, TokenId, TokenMeta, ReshufflePolicy,
} from "../core/types.js";
export { Emitter, type EventHandler, type IEvent } from "../core/events.js";
export { mulberry32, shuffleArray } from "../core/random.js";
export {
  loadTokenSetJSON, parseTokenSetObject, type ParsedTokenSet, type TokenSetInput,
} from "../core/loaders/tokenSetLoader.js";

export {
  Engine, DispatchError, type DispatchErrorCode, type DispatchFailure, type DispatchOutcome,
  type DispatchSuccess, type EngineNetworkOptions, type EngineOptions, type IActionProfiler,
} from "./Engine.js";
export type { IEngineSnapshot } from "./types.js";
export { Action, type ActionOptions } from "./Action.js";
export {
  hasAction, listActions, listActionsByCategory, registerAction, unregisterAction,
  type ActionExecutionContext, type ActionHandler,
} from "./actions.js";
export { Agent, type AgentOptions, type IAgent } from "./Agent.js";
export { GameLoop } from "./GameLoop.js";
export { Policy, type PolicyCondition, type PolicyEffect, type PolicyOptions } from "./Policy.js";
export { RuleEngine, type Rule, type RuleCondition, type RuleSequence } from "./RuleEngine.js";
export { Script, type RunOptions, type ScriptJSON, type ScriptStep } from "./Script.js";
export {
  CheckpointAttestationError, CheckpointAttesterNotConfiguredError, InvalidCheckpointAttestationRequestError,
  type CheckpointKind, type CheckpointAttestationRequest, type CheckpointAttestationResult,
  type CheckpointAttester, type CheckpointAttestationErrorCode,
} from "./CheckpointAttester.js";

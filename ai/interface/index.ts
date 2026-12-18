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

/*
 * interface/index.ts
 * Barrel exports for HyperToken RL interfaces
 */

// OpenAI Gym interface (single-agent)
export {
  GymEnvironment,
  type Observation,
  type ActionID,
  type StepResult,
  type Space,
} from "./Gym.js";
export { SessionGym, type SessionGymOptions } from "./SessionGym.js";

export {
  createRLAdapter, terminalReward, type RLBinding, type RLPlayerFrame, type RLPlayerOptions, type RLTransition,
} from "./RLPlayer.js";

// PettingZoo AEC interface (multi-agent, turn-based)
export { AECEnvironment, type AECStepResult } from "./PettingZoo.js";
export { SessionAEC, type SessionAECOptions } from "./SessionAEC.js";

// PettingZoo Parallel interface (multi-agent, simultaneous)
export {
  ParallelEnvironment,
  type ParallelStepResult,
} from "./PettingZooParallel.js";
export { SessionParallel, type SessionParallelOptions } from "./SessionParallel.js";

// ONNX inference agent (browser/Node.js)
export {
  ONNXAgent,
  type ONNXAgentOptions,
  type ONNXMetadata,
} from "./ONNXAgent.js";

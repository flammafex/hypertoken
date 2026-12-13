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
  Observation,
  ActionID,
  StepResult,
  Space,
} from "./Gym.js";

export { createRLAdapter, type RLPlayerFrame, type RLPlayerOptions } from "./RLPlayer.js";

// PettingZoo AEC interface (multi-agent, turn-based)
export { AECEnvironment, AECStepResult } from "./PettingZoo.js";

// PettingZoo Parallel interface (multi-agent, simultaneous)
export {
  ParallelEnvironment,
  ParallelStepResult,
} from "./PettingZooParallel.js";

// ONNX inference agent (browser/Node.js)
export {
  ONNXAgent,
  ONNXAgentOptions,
  ONNXMetadata,
} from "./ONNXAgent.js";

/*
 * Copyright 2026 The Carpocratian Church of Commonality and Equality, Inc.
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

export {
  prisonersDilemma, PAYOFFS, pdStatistics,
  type PDChoice, type PDConfig, type PDMatch, type PDMoves, type PDPayoffs, type PDPlayerView, type PDState,
} from "./PrisonersDilemmaGame.js";
export { prisonersDilemmaRL, PrisonersDilemmaParallel } from "./PrisonersDilemmaParallel.js";
export { STRATEGIES, type PDStrategy } from "./strategies.js";
export { runTournament, type TournamentOptions } from "./tournament.js";

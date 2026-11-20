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

// Bundle entry for Heads Up. build.js turns this into poker.bundle.min.js,
// the only game code the page loads. It's a .js file on purpose:
// tsconfig.build.json includes examples/**/*.ts, so a .ts entry would end up
// in dist/.
//
// poker-web.js renders the human's screen only from buildPlayerView(game, you)
// and gives the bot only buildPlayerView(game, bot) plus the action mask.
// evaluateHand/compareHands describe cards that view already shows.
export { PokerGame } from "../PokerGame.js";
export { evaluateHand, compareHands } from "../HandEvaluator.js";
export { buildPlayerView, createPokerBot } from "../PokerBot.js";

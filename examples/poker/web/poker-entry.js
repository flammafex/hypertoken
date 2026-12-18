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
import { initializeWasm, isWasmInitialized } from "@automerge/automerge";
import { mulberry32 } from "hypertoken-monorepo/engine";
import { createPokerBot } from "../PokerBot.js";
import { nextPokerHand, poker, pokerActionId, pokerActionMask, pokerActionOptions, pokerMove } from "../PokerGame.js";

export { evaluateHand, compareHands } from "../HandEvaluator.js";

// Own the hand and both sessions here. Only the human's view and announced
// bets cross into the renderer, including when a blind ends a hand on setup.
export function openSession(config, human, style, botSeed) {
  const opponent = config.playerNames.find(name => name !== human);
  const bot = createPokerBot(style);
  const random = { next: mulberry32(botSeed) };
  let hand;
  let closed = false;

  async function frame() {
    const { match, you } = hand;
    const observation = you.observe();
    const { view, status } = observation;
    if (status.phase === "finished") {
      config = nextPokerHand(match.state);
      hand = null;
      await match.close();
    }
    return { ...view, validMask: pokerActionMask(observation), actions: pokerActionOptions(view) };
  }

  return {
    async deal(seed) {
      const match = await poker.create(config, { seed });
      if (closed) return match.close();
      hand = { match, you: match.forPlayer(human), computer: match.forPlayer(opponent) };
      return frame();
    },

    async play(actor, index) {
      const session = actor === human ? hand.you : hand.computer;
      const observation = session.observe();
      const { view, legalMoves } = observation;
      const move = actor === human
        ? pokerMove(view.actionMode, index)
        : legalMoves[bot(observation, random)];
      const option = pokerActionOptions(view)[pokerActionId(view.actionMode, move)];
      const result = await session.play(move);
      if (closed) return;
      if (result.status !== "accepted") throw new Error(`Poker move ${result.status}`);
      return { option, view: await frame() };
    },

    async close() {
      closed = true;
      const match = hand?.match;
      hand = null;
      if (match) {
        await match.whenIdle();
        await match.close();
      }
    },
  };
}

/**
 * @param {Response | Promise<Response> | Uint8Array | ArrayBuffer} source
 *   the fetched automerge.wasm (a Response streams-compiles when the server
 *   sends application/wasm).
 */
export async function initAutomerge(source) {
  if (isWasmInitialized()) return;
  await initializeWasm(source);
}

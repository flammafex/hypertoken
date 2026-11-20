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

// Bundle entry for the Liar's Dice web app. build.js turns this into
// liars-dice.bundle.min.js, which is the only engine code the page loads.
//
// Automerge is bundled from its "slim" entry point, so its WASM is a separate
// file (automerge.wasm, copied next to the bundle by build.js). Call
// initAutomerge() once, and wait for it, before creating an Engine.
import { initializeWasm, isWasmInitialized } from "@automerge/automerge";

export { Engine } from "../../../engine/Engine.js";
export { LiarsDiceGame } from "../LiarsDiceGame.js";
export {
  buildPlayerView,
  createLiarsDiceBot,
  formatBidAction,
  parseLiarsDiceAction,
  LIARS_DICE_RULES,
} from "../LiarsDiceBot.js";

/**
 * @param {Response | Promise<Response> | Uint8Array | ArrayBuffer} source
 *   the fetched automerge.wasm (a Response streams-compiles when the server
 *   sends application/wasm).
 */
export async function initAutomerge(source) {
  if (isWasmInitialized()) return;
  await initializeWasm(source);
}

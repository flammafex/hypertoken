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

// Bundle entry for the Ouster web app. build.js turns this into
// coup.bundle.min.js, which is the only engine code the page loads.
//
// Automerge is bundled from its "slim" entry point, so its WASM is a separate
// file (automerge.wasm, copied next to the bundle by build.js). Call
// initAutomerge() once, and wait for it, before creating a match.
import { initializeWasm, isWasmInitialized } from "@automerge/automerge";
import { createHumanAdapter } from "hypertoken-monorepo";
import { mulberry32 } from "hypertoken-monorepo/engine";
import { coup, coupMoveName, seatId, seatIndex } from "../CoupGame.js";
import { createCoupBot } from "../CoupBot.js";

// A pass can be held while the other seats decide. Only the selected
// response is committed. Never return private card indices to the feed.
function proposal(seat, move, play) {
  return {
    seat,
    passes: move.type === "pass",
    async submit() {
      if ((await play()).status !== "accepted") return null;
      return move.type === "keep" || move.type === "lose" ? { type: move.type } : move;
    },
  };
}

export async function openTable({ seed, me, styles }) {
  const numPlayers = styles.length + 1;
  const match = await coup.create({ numPlayers }, { seed });
  const human = createHumanAdapter(match.forPlayer(seatId(me)), coupMoveName);
  const bots = new Map();
  styles.forEach((style, i) => {
    const seat = (me + i + 1) % numPlayers;
    const session = match.forPlayer(seatId(seat));
    const choose = createCoupBot(style);
    const random = { next: mulberry32((seed + 7919 * (i + 1)) >>> 0) };
    bots.set(seat, () => {
      const source = session.observe();
      const move = source.legalMoves[choose(source, random)];
      return proposal(seat, move, () => session.play(move));
    });
  });
  return {
    observe: human.observe,
    activeSeats() {
      const { status } = human.observe();
      return status.phase === "playing" ? status.activePlayers.map(seatIndex) : [];
    },
    chooseHuman(menu, choice) {
      return proposal(me, choice.move, () => human.play(menu.menuId, choice.index));
    },
    chooseBot: seat => bots.get(seat)(),
    async close() {
      await match.whenIdle();
      await match.close();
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

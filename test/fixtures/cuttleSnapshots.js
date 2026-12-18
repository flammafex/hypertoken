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

// Retired sync experiment. These snapshot actions belong only to the test
// engines; importing the fixture never modifies the shared registry.
import { cuttle, cuttleAction, seatId } from "../../examples/cuttle/CuttleGame.js";
import { sanitizeForSync, loadFromSync } from "../../examples/cuttle/crypto.js";

const snapshots = new WeakMap();

export function getCuttleSnapshot(engine) {
  return structuredClone(snapshots.get(engine) ?? null);
}

export function isCuttleGameplayReady(engine) {
  return !engine._cuttleReadinessRequired || engine._cuttleGameplayReady === true;
}

export function setCuttleGameplayReady(engine, ready) {
  engine._cuttleGameplayReady = ready === true;
}

export function configureEncryption(engine, e2e, config) {
  engine._e2e = e2e;
  engine._myPlayerIndex = config.myPlayerIndex;
  engine._hostPeerId = config.hostPeerId;
  engine._peerIds = config.peerIds;
  engine._isHost = config.isHost || false;
  engine._cuttleReadinessRequired = true;
  setCuttleGameplayReady(engine, false);
}

export async function loadCuttleStateFromChronicle(engine) {
  const saved = engine.session.state?.cuttle;
  if (!saved) return false;
  let state = JSON.parse(JSON.stringify(saved));
  if (engine._e2e && engine._myPlayerIndex !== undefined && engine._hostPeerId) {
    if (engine._isHost) {
      const local = snapshots.get(engine);
      state.players.forEach((p, i) => {
        p.hand = local.players[i].hand;
        delete p.handCount;
        delete p.handEncrypted;
      });
    } else {
      state = await loadFromSync(state, engine._e2e, engine._myPlayerIndex, engine._hostPeerId);
    }
  }
  snapshots.set(engine, state);
  return true;
}

export function setupCuttleSync(engine) {
  if (engine._cuttleSyncSetup) return;
  engine._cuttleSyncSetup = true;
  engine.on("state:updated", async e => {
    const source = e?.source ?? e?.payload?.source;
    if (source && source !== "local") await loadCuttleStateFromChronicle(engine);
  });
}

async function publish(engine, context, state) {
  const value = engine._e2e && engine._peerIds ? await sanitizeForSync(state, engine._e2e, engine._peerIds) : state;
  await context.mutate("game:setState", { key: "cuttle", value, replace: true });
  snapshots.set(engine, state);
}

async function deal(engine, { seed, variant = "classic" }, context) {
  const match = await cuttle.create({ variant }, { seed });
  try { await publish(engine, context, match.state); }
  finally { await match.close(); }
}

export const snapshotActions = {
  async "cuttle:init"(engine, options, context) {
    setCuttleGameplayReady(engine, false);
    await deal(engine, options, context);
    if (engine._isHost) setCuttleGameplayReady(engine, true);
    setupCuttleSync(engine);
  },
  "cuttle:reset": deal,
  async "cuttle:republish"(engine, _, context) {
    setCuttleGameplayReady(engine, false);
    await publish(engine, context, snapshots.get(engine));
    if (engine._isHost) setCuttleGameplayReady(engine, true);
  },
  async "cuttle:action"(engine, { action, playerIndex, expectedTurnNumber }, context) {
    if (!isCuttleGameplayReady(engine)) {
      throw new Error("Cuttle gameplay is waiting for the refreshed encrypted session state");
    }
    const state = snapshots.get(engine);
    if (expectedTurnNumber !== undefined && state.turnNumber !== expectedTurnNumber) {
      throw new Error(`Stale action: expected turn ${expectedTurnNumber}, but current is ${state.turnNumber}`);
    }
    const match = await cuttle.create({ variant: state.variant }, { seed: 0 });
    try {
      await match.engine.dispatch("game:setPosition", { value: state });
      const seat = match.forPlayer(seatId(playerIndex));
      const move = seat.observe().legalMoves.find(m => cuttleAction(m, state.phase) === action);
      if (!move || (await seat.play(move)).status !== "accepted") throw new Error("Invalid action");
      await publish(engine, context, match.state);
    } finally { await match.close(); }
  },
};

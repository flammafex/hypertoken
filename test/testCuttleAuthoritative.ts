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

import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict";
import { cuttle } from "../examples/cuttle/CuttleGame.js";
import { CuttleRoomServer } from "../examples/cuttle/CuttleRoomServer.js";
import { CuttleTable, openCuttleMatch } from "../examples/cuttle/CuttleTable.js";
import { finish, test } from "./referenceGame.js";

async function createTable() {
  const table = new CuttleTable("classic", await openCuttleMatch("classic", 4242));
  table.join("alice");
  table.join("bob");
  return table;
}

await test("failed position commit leaves the same board, menu and public and engine histories", async () => {
  const table = await createTable();
  const { engine } = table.match;
  const before = table.snapshot("bob"), position = table.match.state, history = engine.history.slice();
  const change = engine.session.change;
  try {
    engine.session.change = () => { throw new Error("forced commit failure"); };
    await rejects(table.play("bob", "draw"));
    deepStrictEqual(table.snapshot("bob"), before);
    deepStrictEqual(table.match.state, position);
    deepStrictEqual(engine.history, history);
    engine.session.change = change;
    await table.play("bob", "draw");
    strictEqual(engine.history.at(-1)?.type, "game:play");
    strictEqual(table.snapshot("alice")._gameState.history.length, 1);
  } finally {
    engine.session.change = change;
    await table.match.close();
  }
});

await test("a failed deal leaves ready votes intact; a successful deal invalidates both old menus", async () => {
  const table = await createTable();
  const first = table.match;
  const create = () => openCuttleMatch("classic", 4242);
  try {
    const opening = table.snapshot("bob");
    const position = first.state;
    await first.engine.dispatch("game:setPosition", { value: { ...position, winner: 0, phase: "complete" } });
    await table.readyUp("alice", create);
    const before = table.snapshot("bob");
    ok(table.accepts("bob", "cuttle:ready", { menuId: before.menuId }));
    await rejects(table.readyUp("bob", async () => { throw new Error("deal failed"); }));
    deepStrictEqual(table.snapshot("bob"), before);
    strictEqual(table.match, first);
    strictEqual(await table.readyUp("bob", create), first);
    deepStrictEqual(table.match.state, position);
    deepStrictEqual(table.snapshot("alice")._gameState.readyForNextGame, {});
    ok(!table.accepts("bob", "cuttle:action", { menuId: opening.menuId, action: "draw" }));
    ok(!table.accepts("bob", "cuttle:ready", { menuId: before.menuId }));
  } finally { await first.close(); await table.match.close(); }
});

await test("host permutations are validated, replayable and absent from every seat", async () => {
  const deckOrder = Array.from({ length: 54 }, (_, i) => i);
  await rejects(cuttle.create({ variant: "team", deckOrder: deckOrder.map(() => 1) }));
  const game = await cuttle.create({ variant: "team", deckOrder }, { seed: 1, record: true });
  const secure = await openCuttleMatch("team");
  try {
    strictEqual(game.state.players[0].hand[0].id, 53);
    const replay = await cuttle.replay(game.exportRecord());
    try { deepStrictEqual(replay.state, game.state); } finally { await replay.close(); }
    for (const match of [game, secure]) {
      const state = match.state;
      const ids = [...state.deck, ...state.players.flatMap(p => p.hand)].map(c => c.id);
      deepStrictEqual(ids.sort((a, b) => a - b), deckOrder);
      for (let seat = 0; seat < 4; seat++) {
        const view = match.observe(`player_${seat}`).view;
        ok(!("seed" in view) && !("deckOrder" in view) && !("deck" in view));
      }
    }
  } finally { await game.close(); await secure.close(); }
});

await test("failed creation frees the room reservation; teardown releases the match engine", async () => {
  const server = new CuttleRoomServer({ seed: 12, maxRooms: 1 });
  const open = server.openMatch;
  try {
    server.openMatch = async () => { throw new Error("deal failed"); };
    await rejects(server.createRoom("alice"));
    strictEqual(server.listRooms().length, 0);
    server.openMatch = open;
    const starting = server.createRoom("alice");
    strictEqual(server.listRooms().length, 0, "An unfinished table was publicly listed");
    const { roomCode } = await starting;
    const room = server.getRoom(roomCode!)!;
    await server.stop();
    strictEqual(server.tables.size, 0);
    ok(room.engine.isClosed);
  } finally { await server.stop(); }
});

finish();

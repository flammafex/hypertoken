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
import type { AddressInfo } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { WebSocket } from "ws";
import { CuttleRoomServer } from "../examples/cuttle/CuttleRoomServer.js";
import { cuttleAction, seatId, type Card, type CuttleMatch, type CuttleVariant, type Rank } from "../examples/cuttle/CuttleGame.js";

let passed = 0;
let failed = 0;
let requestId = 0;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function same(actual: unknown, expected: unknown, message: string): void {
  assert(isDeepStrictEqual(actual, expected), message);
}

async function test(name: string, run: () => Promise<void>): Promise<void> {
  try {
    await run();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    failed++;
    console.error(`  ✗ ${name}:`, error);
  }
}

class Client {
  readonly ws: WebSocket;
  readonly messages: any[] = [];
  cursor = 0;
  seat = -1;
  id = "";

  constructor(url: string) {
    this.ws = new WebSocket(url);
    this.ws.on("error", () => {}); // A failed connection is reported by waitFor's timeout.
    this.ws.on("message", (data) => this.messages.push(JSON.parse(data.toString())));
  }

  async waitFor(match: (msg: any) => boolean, from = this.cursor): Promise<any> {
    const deadline = Date.now() + 2500;
    while (Date.now() < deadline) {
      const message = this.messages.slice(from).find(match);
      if (message) return message;
      await delay(5);
    }
    throw new Error("Timed out waiting for a Cuttle WebSocket message");
  }

  send(msg: object): void {
    this.ws.send(JSON.stringify(msg));
  }

  async dispatch(type: string, payload: object): Promise<any> {
    const id = ++requestId;
    const from = this.messages.length;
    this.send({ cmd: "dispatch", type, payload, requestId: id });
    return this.waitFor((msg) => msg.requestId === id, from);
  }

  get menuId(): string {
    return this.messages.filter(msg => msg.state?.menuId).at(-1)?.state.menuId;
  }

  async play(action: string): Promise<void> {
    const result = await this.dispatch("cuttle:action", { action, menuId: this.menuId });
    assert(result.cmd === "dispatch:result" && result.ok, `Seat ${this.seat} could not play ${action}`);
  }

  async join(roomCode: string, seat: number, claimedId?: string): Promise<void> {
    const from = this.messages.length;
    this.send({ cmd: "room:join", roomCode, clientId: claimedId });
    const joined = await this.waitFor((msg) => msg.cmd === "room:joined" || msg.cmd === "room:error", from);
    assert(joined.cmd === "room:joined" && joined.playerIndex === seat, `Expected to join as seat ${seat}`);
    this.seat = seat;
  }
}

async function withRoom(variant: CuttleVariant, seed: number, run: (room: {
  roomCode: string;
  game: CuttleMatch;
  server: CuttleRoomServer;
  connect: () => Promise<Client>;
  p0: Client;
  p1: Client;
}) => Promise<void>): Promise<void> {
  const server = new CuttleRoomServer({ port: 0, seed });
  const clients: Client[] = [];
  await server.start();
  const { port } = server.wss!.address() as AddressInfo;
  const connect = async () => {
    const client = new Client(`ws://127.0.0.1:${port}`);
    clients.push(client);
    const welcome = await client.waitFor((msg) => msg.cmd === "welcome");
    same(welcome.state, { inRoom: false }, "Unseated welcome must not include room state");
    client.id = welcome.clientId;
    return client;
  };
  try {
    const p0 = await connect();
    p0.send({ cmd: "room:create", variant, clientId: "ignored", seed: seed + 1 });
    const created = await p0.waitFor((msg) => msg.cmd === "room:created");
    assert(created.state.playerIndex === 0, "Creator was not assigned seat 0");
    p0.seat = 0;
    const roomCode = created.roomCode;
    const game = server.tables.get(roomCode)!.match;
    same(server.getRoom(roomCode)!.engine, game.engine, "Room must own the match engine");
    same(game.state.players[0].hand, created.state._gameState.game.players[0].hand, "Creator hand not projected");
    const p1 = await connect();
    // A claimed identity in the join envelope cannot influence seat assignment.
    await p1.join(roomCode, 1, p0.id);
    await run({ roomCode, game, server, connect, p0, p1 });
  } finally {
    for (const client of clients) client.ws.close();
    await server.stop();
  }
}

function assertNoCards(message: any, cards: Card[]): void {
  const ids = new Set(cards.map((card) => card.id));
  function visit(value: unknown): void {
    if (!value || typeof value !== "object") return;
    if ("rank" in value && "suit" in value && "id" in value && typeof value.id === "number") {
      assert(!ids.has(value.id), `${message.cmd} leaked private card ID ${value.id}`);
    }
    for (const child of Object.values(value)) visit(child);
  }
  visit(message);
  const wire = JSON.stringify(message);
  for (const card of cards) {
    // Rules engine history identifies cards as e.g. 7D or AC.
    const compactName = `${card.rank}${card.suit[0].toUpperCase()}`;
    assert(!new RegExp(`\\b${compactName}\\b`).test(wire), `${message.cmd} named private card ${compactName}`);
  }
}

async function auditTraffic(game: CuttleMatch, clients: Client[], glasses?: { viewer: number; target: number }): Promise<void> {
  const truth = game.state;
  const knownClientIds = clients.map((client) => client.id);
  await Promise.all(clients.map(async (client) => {
    client.send({ cmd: "describe" });
    client.send({ cmd: "history", fromIndex: 0 });
    const historyReply = await client.waitFor((msg) => msg.cmd === "history");
    same(historyReply.actions, [], "Raw engine history must not leave the server");
    const end = client.messages.indexOf(historyReply);
    const traffic = client.messages.slice(client.cursor, end + 1);
    client.cursor = end + 1;
    const describeReply = traffic.at(-2);
    assert(describeReply?.cmd === "state" && describeReply.state.playerIndex === client.seat,
      "Describe must use the connection's current seat");

    for (const msg of traffic) {
      const view = msg.state?._gameState ? msg.state : null;
      const viewer = view ? view.playerIndex : client.seat;
      assert(viewer === client.seat || viewer === -1, `${msg.cmd} showed a different seat`);
      const canSeeHand = (seat: number) =>
        seat === viewer || (glasses !== undefined && glasses.viewer === viewer && glasses.target === seat);
      const hidden = [
        ...truth.deck,
        ...truth.players.flatMap(({ hand }, seat) => canSeeHand(seat) ? [] : hand),
        ...(truth.currentPlayer === viewer ? [] : truth.sevenRevealedCards ?? []),
        ...(truth.currentPlayer === viewer || !truth.sevenDrawnCard ? [] : [truth.sevenDrawnCard]),
      ];
      assertNoCards(msg, hidden);
      assert(!knownClientIds.some((id) => id !== client.id && JSON.stringify(msg).includes(id)),
        `${msg.cmd} leaked another connection ID`);
      if (!view) continue;

      const room = view._gameState;
      same(room.game.deckSize, truth.deck.length, "Deck must be count-only");
      assert(!("deck" in room.game) && !("seed" in room.game) && !("deckOrder" in room.game), "Host deal leaked");
      assert(room.history.every((entry: any) => !("action" in entry)), "History must not include raw commands");
      assert(Object.values(room.players).every((value) => typeof value === "boolean"), "Lobby should show only seat occupancy");
      const expectedActions = viewer < 0 || !room.gameStarted ? {} : { [viewer]: actions(game, viewer) };
      same(view.validActions, expectedActions, "Valid actions must be scoped to own seat");
      same(view.labels.length, expectedActions[viewer]?.length ?? 0, "Labels exposed a different menu");
      if (viewer < 0) assert(!("menuId" in view), "Spectator received a menu ID");
      const handIds = (hand: (Card | null)[]) => hand.map((card) => card?.id ?? null);
      for (const [seat, player] of truth.players.entries()) {
        same(room.game.players[seat].handSize, player.hand.length, "Hand size mismatch");
        same(room.game.players[seat].hand?.map((c: Card) => c.id) ?? null, canSeeHand(seat) ? handIds(player.hand) : null,
          `Seat ${viewer} saw the wrong hand for seat ${seat}`);
      }
      same(handIds(room.game.sevenRevealedCards ?? []), handIds(viewer === truth.currentPlayer ? truth.sevenRevealedCards ?? [] : []),
        "Seven choice was not private to its actor");
      same(room.game.sevenDrawnCard?.id ?? null, viewer === truth.currentPlayer ? truth.sevenDrawnCard?.id ?? null : null,
        "Seven draw was not private to its actor");
      same(room.game.pendingRoyal?.respondersRemaining ?? [],
        truth.pendingRoyal?.respondersRemaining.filter((seat) => seat === viewer) ?? [],
        "Other seats' eligibility to play a Nine must be private");
      if (truth.pendingRoyal) {
        const eligible = truth.pendingRoyal.respondersRemaining.includes(viewer);
        same(room.game.decisionPlayer, eligible ? viewer : null, "Turn indicator disclosed a Nine");
      }
    }
  }));
}

function actions(game: CuttleMatch, seat: number) {
  const obs = game.observe(seatId(seat));
  return obs.legalMoves.map(move => cuttleAction(move, obs.view.phase));
}

function handCard(game: CuttleMatch, seat: number, rank: Rank): Card {
  const card = game.state.players[seat].hand.find((candidate) => candidate.rank === rank);
  assert(card, `Fixed deal should give seat ${seat} a ${rank}`);
  return card;
}

await test("public snapshots hide hands and deck; seat and admin changes are authorized by connection", async () => {
  await withRoom("classic", 4242, async ({ roomCode, game, connect, p0, p1 }) => {
    const spectator = await connect();
    await spectator.join(roomCode, -1, p0.id);
    const clients = [p0, p1, spectator];
    await auditTraffic(game, clients);

    await p1.play("draw");
    await auditTraffic(game, clients);
    const before = game.state;
    assert(before.currentPlayer === 0 && actions(game, 0).includes("draw"), "Spoofed action should be legal for the victim");
    for (const [sender, type, payload] of [
      [p1, "cuttle:action", { action: "draw", menuId: p0.menuId }],
      [p0, "cuttle:action", { action: "draw", menuId: p1.menuId }],
      [spectator, "cuttle:action", { action: "draw", menuId: p0.menuId }],
      [p0, "cuttle:action", { action: "draw", menuId: p0.menuId, playerIndex: 0 }],
      [p0, "cuttle:ready", { menuId: p0.menuId }],
      [p0, "game:play", { player: "player_0", move: { type: "draw" } }],
      [p0, "game:setPosition", { value: { ...before, winner: 0 } }],
      [p1, "cuttle:action", { action: "draw", clientId: p0.id }],
      [p1, "cuttle:ready", { clientId: p0.id }],
      [p1, "cuttle:ready", {}],
      [spectator, "cuttle:action", { action: "draw", clientId: p0.id }],
      [p1, "game:setState", { key: "gameState", value: { gameStarted: false }, replace: true }],
      [p1, "cuttle:init", { seed: 12 }],
      [p1, "cuttle:register", { clientId: p0.id }],
      [p1, "cuttle:unregister", { clientId: p0.id }],
      [p1, "cuttle:reset", { seed: 12 }],
    ] as const) {
      const rejected = await sender.dispatch(type, payload);
      assert(rejected.cmd === "error" && rejected.message === "Action rejected", `${type} was not rejected`);
      same(game.state, before, `${type} changed the game`);
    }
    await auditTraffic(game, clients);

    await p0.play("draw");
    await auditTraffic(game, clients);
    await p1.play(`oneoff:${handCard(game, 1, "4").id}`);
    await auditTraffic(game, clients);
    await p0.play("pass");
    assert(game.state.phase === "resolve_four", "Fixture did not reach Four discard choices");
    await auditTraffic(game, clients);
    const old = p0.menuId;
    for (let i = 0; i < 2; i++) {
      const discard = actions(game, 0).find((action) => action.startsWith("discard:"));
      assert(discard, "Seat 0 should be able to make its required discard");
      if (i === 1) {
        const stale = await p0.dispatch("cuttle:action", { menuId: old, action: discard });
        same(stale.message, "Action rejected", "A previous menu worked twice in one turn");
      }
      await p0.play(discard);
      await auditTraffic(game, clients);
    }
    await p0.play("draw");
    await auditTraffic(game, clients);
    await p1.play(`permanent:${handCard(game, 1, "8").id}`);
    await auditTraffic(game, clients, { viewer: 1, target: 0 });

    const previous = p0.menuId;
    p0.ws.close();
    await p1.waitFor((msg) => msg.state?._gameState?.disconnectedSlots.includes(0));
    const replacement = await connect();
    await replacement.join(roomCode, 0);
    await auditTraffic(game, [replacement, p1, spectator], { viewer: 1, target: 0 });
    const replay = await replacement.dispatch("cuttle:action", { action: "draw", menuId: previous });
    same(replay.message, "Action rejected", "Replacement could reuse a previous seat's menu");
    replacement.send({ cmd: "room:leave" });
    const late = await replacement.dispatch("cuttle:action", { action: "draw", menuId: replacement.menuId });
    same(late.cmd, "error", "A queued move ran after leaving the room");
    await replacement.waitFor((msg) => msg.cmd === "room:left");
    replacement.send({ cmd: "describe" });
    const outside = await replacement.waitFor((msg) => msg.state?.inRoom === false, replacement.cursor);
    same(outside.state, { inRoom: false }, "Explicit room leave must revoke private state access");
  });
});

await test("a disconnect during a room switch releases both the old seat and the unfinished room", async () => {
  await withRoom("classic", 42, async ({ server, roomCode, game, p0, p1, connect }) => {
    const oldMenu = p1.menuId;
    const next = await server.openMatch("standard");
    let finishDeal!: () => void;
    const dealing = new Promise<CuttleMatch>(resolve => { finishDeal = () => resolve(next); });
    server.openMatch = () => dealing;
    try {
      p1.send({ cmd: "room:create", variant: "standard" });
      await p0.waitFor(msg => msg.state?._gameState?.disconnectedSlots.includes(1));
      same(server.listRooms().map(r => r.roomCode), [roomCode], "Unfinished room was publicly listed");
      const disconnected = new Promise<void>(resolve => server.once("client:disconnected", () => resolve()));
      p1.ws.close();
      await disconnected;
      const deleted = new Promise<void>(resolve => server.once("room:deleted", () => resolve()));
      finishDeal();
      await deleted;
      same([...server.tables.keys()], [roomCode], "Abandoned deal retained its table");
      assert(!server.getClientRoom(p1.id), "Disconnected client still has a room");
      const replacement = await connect();
      await replacement.join(roomCode, 1);
      assert(next.engine.isClosed && !game.engine.isClosed, "Wrong engine closed after disconnect");
      const stale = await replacement.dispatch("cuttle:action", { menuId: oldMenu, action: "draw" });
      same(stale.message, "Action rejected", "Old occupant's menu was accepted");
      await replacement.play("draw");
    } finally {
      finishDeal();
      await next.close();
    }
  });
});

await test("simultaneous votes replace one finished match; a spectator and stale menus cannot replay the deal", async () => {
  await withRoom("classic", 42, async ({ game, roomCode, server, p0, p1, connect }) => {
    const spectator = await connect();
    await spectator.join(roomCode, -1);
    await auditTraffic(game, [p0, p1, spectator]);
    const opening = p1.menuId;
    const draw = { menuId: opening, action: "draw" };
    const pair = await Promise.all([p1.dispatch("cuttle:action", draw), p1.dispatch("cuttle:action", draw)]);
    same(pair.map(m => m.cmd), ["dispatch:result", "error"], "Duplicate draw");
    same(game.engine.history.filter(action => action.type === "game:play").length, 1, "Unexpected committed decisions");
    await game.engine.dispatch("game:setPosition", { value: { ...game.state, phase: "complete", winner: 1 } });
    const clients = [p0, p1, spectator];
    await Promise.all(clients.map(c => c.waitFor(m => m.state?._gameState?.game.phase === "complete")));
    const forged = await spectator.dispatch("cuttle:ready", { menuId: p0.menuId });
    same(forged.message, "Action rejected", "Spectator voted");
    const finished = p1.menuId;
    const from = spectator.messages.length;
    const votes = await Promise.all([p0, p1].map(c => c.dispatch("cuttle:ready", { menuId: c.menuId })));
    same(votes.map(m => m.ok), [true, true], "Valid votes rejected");
    const restarted = await spectator.waitFor(m => m.state?._gameState?.game.phase === "play", from);
    same(restarted.state._gameState.readyForNextGame, {}, "Rematch inherited votes");
    same(restarted.state._gameState.history, [], "Rematch inherited history");
    const next = server.tables.get(roomCode)!.match;
    assert(next !== game && game.engine.isClosed && server.getRoom(roomCode)?.engine === next.engine, "Bad rematch binding");
    same(next.state.turnNumber, 0, "New deal advanced");
    same((await p1.dispatch("cuttle:ready", { menuId: finished })).cmd, "error", "Old vote accepted");
    same((await p1.dispatch("cuttle:action", draw)).cmd, "error", "Identical deal accepted old menu");
    await p1.play("draw");
    same(next.state.turnNumber, 1, "New deal didn't accept a valid menu");
    const broadcast = await spectator.waitFor(m => m.state?._gameState?.game.turnNumber === 1,
      spectator.messages.indexOf(restarted) + 1);
    same(broadcast.state._gameState.history.length, 1, "Missing first move of rematch");
    same(broadcast.state.validActions, {}, "Rematch gave spectator a player menu");
  });
});

for (const variant of ["classic", "standard"] as const) {
  await test(`${variant} Seven reveal is hidden from the countering player, spectator and history`, async () => {
    await withRoom(variant, 42, async ({ roomCode, game, connect, p0, p1 }) => {
      const spectator = await connect();
      await spectator.join(roomCode, -1);
      const clients = [p0, p1, spectator];
      await auditTraffic(game, clients);
      await p1.play(`oneoff:${handCard(game, 1, "7").id}`);
      await auditTraffic(game, clients);
      await p0.play("pass");
      assert(game.state.phase === (variant === "classic" ? "resolve_seven" : "resolve_seven_choose"),
        "Fixture did not reach a Seven reveal");
      await auditTraffic(game, clients);
      await p1.play(actions(game, 1).find((action) => action.startsWith("seven_point:"))!);
      await auditTraffic(game, clients);
    });
  });
}

await test("cutthroat Glasses show exactly the chosen hand", async () => {
  await withRoom("cutthroat", 42, async ({ roomCode, game, connect, p0, p1 }) => {
    const p2 = await connect();
    await p2.join(roomCode, 2);
    const spectator = await connect();
    await spectator.join(roomCode, -1);
    const clients = [p0, p1, p2, spectator];
    await auditTraffic(game, clients);
    await p1.play(`permanent:${handCard(game, 1, "8").id}`);
    await auditTraffic(game, clients, { viewer: 1, target: 0 });
    await p1.play("peek:2");
    await auditTraffic(game, clients, { viewer: 1, target: 2 });
  });
});

await test("team Royal response does not list the other seats that hold Nines", async () => {
  await withRoom("team", 9898, async ({ roomCode, game, connect, p0, p1 }) => {
    const p2 = await connect();
    await p2.join(roomCode, 2);
    const p3 = await connect();
    await p3.join(roomCode, 3);
    const spectator = await connect();
    await spectator.join(roomCode, -1);
    const clients = [p0, p1, p2, p3, spectator];
    await auditTraffic(game, clients);
    await p1.play(`permanent:${handCard(game, 1, "Q").id}`);
    same(game.state.pendingRoyal?.respondersRemaining, [0, 2], "Fixture did not reach a two-seat Royal response");
    same(game.observe("player_0").status, { phase: "playing", activePlayers: ["player_0"] }, "Responder saw another Nine");
    same(game.observe("player_1").status, { phase: "playing", activePlayers: [] }, "Royal owner saw responders");
    await auditTraffic(game, clients);
    await p0.play("pass");
    await auditTraffic(game, clients);
    same(p1.messages.filter(m => m.state?._gameState).at(-1).state._gameState.history.at(-1).playerIndex, null,
      "Passing revealed who held a Nine");
    await p2.play(`nine_response:${handCard(game, 2, "9").id}`);
    same(game.state.phase, "play", "Nine did not return the Royal");
  });
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

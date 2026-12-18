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

import { WebSocketServer } from 'ws';
import { createHumanAdapter } from 'hypertoken-monorepo';
import { blackjack, nextBlackjackRound } from './BlackjackGame.js';
import { formatBlackjack } from './BlackjackMenu.js';

// A local two-terminal demo. Seat names select an empty chair, not an identity.
const server = new WebSocketServer({
  host: process.env.BLACKJACK_HOST ?? '127.0.0.1', port: Number(process.env.PORT ?? 9090), maxPayload: 1024,
});
const names = ['Alice', 'Bob'];
const seed = process.env.BLACKJACK_SEED === undefined ? undefined : Number(process.env.BLACKJACK_SEED);
if (seed !== undefined && seed !== (seed >>> 0)) throw new RangeError('Expected an unsigned 32-bit seed');
const sockets = new Map();
let round;
let pending = Promise.resolve();

function send(name, message) {
  sockets.get(name)?.send(JSON.stringify(message));
}

async function publish() {
  const { match, seats } = round;
  for (const name of names) {
    const menu = seats.get(name).observe();
    send(name, {
      text: formatBlackjack(menu), round: menu.view.round, menuId: menu.menuId,
      actions: menu.choices.map(choice => choice.move.type),
    });
  }
  if (match.status().phase === 'finished') {
    const next = nextBlackjackRound(match.state);
    await match.close();
    round = undefined;
    if (next.players.some(p => p.bankroll < 5)) {
      for (const socket of sockets.values()) socket.close(1000, 'Table minimum no longer covered');
    } else {
      startBetting(next);
    }
  }
}

function startBetting(options) {
  round = { options, bets: new Map() };
  for (const p of options.players) promptBet(p);
}

function promptBet(p) {
  send(p.name, {
    text: `${p.name}: bankroll ${p.bankroll} · bet 5–${Math.min(Math.floor(p.bankroll), 500)} [${Math.min(Math.floor(p.bankroll), 10)}]`,
    round: round.options.continuation?.round ?? 1, betting: true, defaultBet: Math.min(Math.floor(p.bankroll), 10),
  });
}

async function receive(name, message) {
  if (!round || !message || typeof message !== 'object') return;
  if (round.match) {
    if (message.round !== round.match.state.round) return;
    const seat = round.seats.get(name);
    const result = await seat.play(message.menuId, message.index);
    if (result.status === 'accepted') await publish();
    return;
  }
  const { options, bets } = round;
  if (message.round !== (options.continuation?.round ?? 1) || bets.has(name)) return;
  const p = options.players.find(player => player.name === name);
  const { bet } = message;
  if (!Number.isInteger(bet) || bet < 5 || bet > Math.min(500, p.bankroll)) return promptBet(p);
  bets.set(name, bet);
  if (bets.size < names.length) return;
  const players = options.players.map(p => ({ ...p, bet: bets.get(p.name) }));
  const match = await blackjack.create({ ...options, players }, {
    seed: seed === undefined ? undefined : (seed + message.round - 1) >>> 0,
  });
  round = { match, seats: new Map(names.map(id => [id, createHumanAdapter(match.forPlayer(id))])) };
  await publish();
}

function enqueue(task) {
  pending = pending.then(task).catch(() => {
    for (const socket of sockets.values()) socket.close(1011, 'Table closed');
  });
}

server.on('connection', (socket, request) => {
  socket.on('error', () => socket.terminate());
  const name = request.url.slice(1);
  if (!names.includes(name) || sockets.has(name)) return socket.close(1008, 'Choose an empty seat: Alice or Bob');
  sockets.set(name, socket);
  send(name, { text: `Seated as ${name}. Waiting for both players.` });
  if (sockets.size === names.length) enqueue(() => startBetting({ players: names.map(name => ({ name, bankroll: 1000 })) }));
  socket.on('message', bytes => {
    let message;
    try { message = JSON.parse(bytes.toString()); } catch { return; }
    enqueue(() => sockets.get(name) === socket && receive(name, message));
  });
  socket.on('close', () => enqueue(async () => {
    if (sockets.get(name) !== socket) return;
    sockets.delete(name);
    for (const peer of sockets.values()) peer.close(1000, 'Other seat left the table');
    sockets.clear();
    const match = round?.match;
    round = undefined;
    await match?.close();
  }));
});
server.on('listening', () => process.stdout.write(`Blackjack on port ${server.address().port}. Join as Alice and Bob.\n`));

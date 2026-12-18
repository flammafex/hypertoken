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

import { createInterface } from 'node:readline';
import WebSocket from 'ws';

const name = process.argv[2] ?? 'Alice';
const address = process.env.BLACKJACK_URL ?? 'ws://127.0.0.1:9090';
const socket = new WebSocket(`${address}/${name}`);
const input = createInterface({ input: process.stdin, output: process.stdout });
let menu;
socket.on('message', bytes => {
  menu = JSON.parse(bytes.toString());
  process.stdout.write(`\n${menu.text}\n`);
  if (menu.betting || menu.actions?.length) process.stdout.write('> ');
});
input.on('line', line => {
  const command = line.trim().toLowerCase();
  if (command === 'q') return socket.close();
  if (!menu) return;
  const { round, menuId, actions, betting } = menu;
  if (betting) {
    socket.send(JSON.stringify({ round, bet: Number(command || menu.defaultBet) }));
  } else {
    const index = /^\d+$/.test(command) ? Number(command) : actions?.indexOf(command);
    if (!actions?.[index]) return process.stdout.write('Choose a displayed action by name or number.\n');
    socket.send(JSON.stringify({ round, menuId, index }));
  }
  menu = undefined;
});
input.on('close', () => socket.close());
socket.on('error', error => process.stderr.write(`${error.message}\n`));
socket.on('close', (_, reason) => {
  process.stdout.write(`${reason}\n`);
  input.close();
});

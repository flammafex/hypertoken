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

import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { spawn } from "node:child_process";
import { on, once } from "node:events";
import { WebSocket } from "ws";
import { finish, test } from "./referenceGame.js";

await test("Two terminals see private menus, submit only their own current choices and carry separate wallets", async () => {
  const signal = AbortSignal.timeout(10_000);
  const host = spawn(process.execPath, ["--loader", "./test/ts-esm-loader.js", "examples/blackjack/server.js"], {
    env: { ...process.env, BLACKJACK_HOST: "127.0.0.1", PORT: "0", BLACKJACK_SEED: "1" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const sockets: WebSocket[] = [];
  try {
    const [line] = await once(host.stdout, "data", { signal });
    const port = /port (\d+)/.exec(line.toString())?.[1];
    ok(port);
    function join(name: string) {
      const socket = new WebSocket(`ws://127.0.0.1:${port}/${name}`);
      sockets.push(socket);
      const messages = on(socket, "message", { signal });
      return {
        socket,
        async read() {
          const next = await messages.next();
          if (next.done) throw new Error("Table closed before sending a menu");
          return JSON.parse(next.value[0].toString());
        },
        send(message: object) { socket.send(JSON.stringify(message)); },
      };
    }
    const alice = join("Alice");
    ok((await alice.read()).text.includes("Alice"));
    const duplicate = join("Alice");
    strictEqual((await once(duplicate.socket, "close", { signal }))[0], 1008);
    const bob = join("Bob");
    ok((await bob.read()).text.includes("Bob"));
    for (const seat of [alice, bob]) strictEqual((await seat.read()).betting, true);
    alice.send({ round: 1, bet: 2000 });
    strictEqual((await alice.read()).betting, true);
    alice.send({ round: 1, bet: 10 });
    bob.send({ round: 1, bet: 25 });
    const first = await alice.read();
    const waiting = await bob.read();
    deepStrictEqual(waiting.actions, []);
    for (const frame of [first, waiting]) {
      deepStrictEqual(Object.keys(frame).sort(), ["actions", "menuId", "round", "text"]);
      ok(frame.text.includes("Dealer: [hidden] 9♣") && !frame.text.includes("K♣"));
    }
    ok(first.text.includes("Bankroll: 990") && !first.text.includes("975"));
    ok(waiting.text.includes("Bankroll: 975") && !waiting.text.includes("990"));
    alice.send({ round: 1, menuId: first.menuId, index: first.actions.indexOf("stand") });
    deepStrictEqual((await alice.read()).actions, []);
    const active = await bob.read();
    const hit = active.actions.indexOf("hit");
    ok(hit >= 0);
    bob.send({ round: 1, menuId: waiting.menuId, index: hit });
    bob.send({ round: 0, menuId: active.menuId, index: hit });
    bob.send({ round: 1, menuId: active.menuId, index: active.actions.indexOf("stand") });
    const result = await alice.read();
    ok(result.text.includes("Dealer: K♣ 9♣") && result.text.includes("Bankroll: 1000"));
    ok((await bob.read()).text.includes("Bankroll: 975"));
    strictEqual((await alice.read()).round, 2);
    ok((await bob.read()).text.includes("bankroll 975"));
    alice.socket.close();
    strictEqual((await once(bob.socket, "close", { signal }))[0], 1000);
  } finally {
    for (const socket of sockets) socket.terminate();
    host.kill();
  }
});

finish();

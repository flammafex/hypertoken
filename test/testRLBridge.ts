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

import { deepStrictEqual, strictEqual } from "node:assert";
import { once } from "node:events";
import { WebSocket } from "ws";
import { EnvServer } from "../ai/bridge/server.js";
import type { Command, Response } from "../ai/bridge/protocol.js";

let failed = 0;
let passed = 0;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function test(name: string, run: () => Promise<void>): Promise<void> {
  try {
    await run();
    passed++;
    console.log(`✓ ${name}`);
  } catch (error) {
    failed++;
    console.error(`✗ ${name}`, error);
  }
}

async function request(socket: WebSocket, command: Command): Promise<Response> {
  const response = once(socket, "message", { signal: AbortSignal.timeout(5_000) });
  socket.send(JSON.stringify(command));
  const [data] = await response;
  return JSON.parse(data.toString()) as Response;
}

await test("bridge reset, step, terminal reward and independent connections", async () => {
  const server = new EnvServer({ port: 0, envType: "blackjack", envOptions: { numAgents: 1 }, apiToken: "smoke-test" });
  await server.start();
  const url = `ws://127.0.0.1:${server.port}`;
  const a = new WebSocket(url, { headers: { "X-API-Token": "smoke-test" } });
  const b = new WebSocket(`${url}?token=smoke-test`);
  try {
    await Promise.all([once(a, "open"), once(b, "open")]);
    const meta = await request(a, { cmd: "env_info" });
    assert("possible_agents" in meta && "observation_spaces" in meta, "environment metadata");
    const [agent] = meta.possible_agents;
    strictEqual(meta.action_spaces[agent].n, 5);
    deepStrictEqual(meta.observation_spaces[agent].shape, [7]);

    for (const ws of [a, b]) deepStrictEqual(await request(ws, { cmd: "reset", seed: 42 }), { ok: true });
    const before = await request(a, { cmd: "observe", agent });
    deepStrictEqual(before, await request(b, { cmd: "observe", agent }));
    const mask = await request(a, { cmd: "action_mask", agent });
    assert("mask" in mask && mask.mask?.[1], "stand must be legal");
    deepStrictEqual(await request(a, { cmd: "step", action: 1 }), { ok: true });
    const terminal = await request(a, { cmd: "last", agent });
    assert("terminated" in terminal && terminal.terminated && !terminal.truncated, "stand settles the single-agent round");
    strictEqual(terminal.reward, Number(terminal.info.bankroll) - 1000);
    deepStrictEqual(await request(a, { cmd: "agents" }), { agents: [] });
    deepStrictEqual(await request(b, { cmd: "agents" }), { agents: [agent] });
    deepStrictEqual(await request(b, { cmd: "observe", agent }), before);
    assert("error" in await request(a, { cmd: "step", action: 1 }), "reject steps after termination");
  } finally {
    a.terminate();
    b.terminate();
    server.stop();
  }
});

await test("Liar's Dice: discover spaces before reset, challenge, close and replay an episode", async () => {
  const server = new EnvServer({
    port: 0, envType: "liars-dice", envOptions: { numPlayers: 2, startingDice: 1 }, apiToken: "smoke-test",
  });
  await server.start();
  const socket = new WebSocket(`ws://127.0.0.1:${server.port}?token=smoke-test`);
  try {
    await once(socket, "open");
    const meta = await request(socket, { cmd: "env_info" });
    assert("observation_spaces" in meta, "environment metadata");
    deepStrictEqual(meta.possible_agents, ["player_0", "player_1"]);
    const [bidder, caller] = meta.possible_agents;
    deepStrictEqual(meta.observation_spaces[bidder].shape, [19]);
    strictEqual(meta.action_spaces[caller].n, 11);

    deepStrictEqual(await request(socket, { cmd: "reset", seed: 61 }), { ok: true });
    const opening = await request(socket, { cmd: "observe", agent: bidder });
    assert("observation" in opening, "opening roll");
    deepStrictEqual(opening.observation.slice(0, 6), [0, 0, 0, 1, 0, 0]);
    deepStrictEqual(await request(socket, { cmd: "step", action: 0 }), { error: "Illegal action" });
    deepStrictEqual(await request(socket, { cmd: "step", action: 1 }), { ok: true });
    deepStrictEqual(await request(socket, { cmd: "agent_selection" }), { agent: caller });
    const mask = await request(socket, { cmd: "action_mask", agent: caller });
    assert("mask" in mask && mask.mask?.[0] && !mask.mask[1], "can challenge but cannot repeat the bid");
    deepStrictEqual(await request(socket, { cmd: "step", action: 0 }), { ok: true });
    deepStrictEqual(await request(socket, { cmd: "rewards" }), { rewards: { player_0: -1, player_1: 1 } });
    deepStrictEqual(await request(socket, { cmd: "agents" }), { agents: [] });

    deepStrictEqual(await request(socket, { cmd: "close" }), { ok: true });
    assert("error" in await request(socket, { cmd: "observe", agent: bidder }), "closed episode");
    deepStrictEqual(await request(socket, { cmd: "reset", seed: 0x1_0000_0000 + 61 }), { ok: true });
    deepStrictEqual(await request(socket, { cmd: "observe", agent: bidder }), opening);
  } finally {
    socket.terminate();
    server.stop();
  }
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

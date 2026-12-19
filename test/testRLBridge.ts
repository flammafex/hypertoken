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

import { deepStrictEqual, rejects, strictEqual } from "node:assert";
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

await test("bridge rejects unknown backends before listening", async () => {
  const server = new EnvServer({ port: 0, envOptions: { backend: "mem" } });
  try {
    await rejects(server.start(), /backend.*memory.*document/);
    strictEqual(server.port, undefined);
  } finally {
    server.stop();
  }
});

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

await test("Coup: first responder, private exchanges, fixed keep slots and elimination rewards", async () => {
  const server = new EnvServer({ port: 0, envType: "coup", envOptions: { numPlayers: 3 }, apiToken: "smoke-test" });
  await server.start();
  const socket = new WebSocket(`ws://127.0.0.1:${server.port}?token=smoke-test`);
  try {
    await once(socket, "open");
    const meta = await request(socket, { cmd: "env_info" });
    assert("observation_spaces" in meta, "episode metadata before reset");
    const [a, b, c] = meta.possible_agents;
    deepStrictEqual(meta.observation_spaces[a].shape, [120]);
    strictEqual(meta.action_spaces[c].n, 40);
    const reset = async () => deepStrictEqual(await request(socket, { cmd: "reset", seed: 7 }), { ok: true });
    async function step(...actions: number[]) {
      for (const action of actions) deepStrictEqual(await request(socket, { cmd: "step", action }), { ok: true });
    }
    async function legal(agent: string) {
      const reply = await request(socket, { cmd: "action_mask", agent });
      assert("mask" in reply && reply.mask, "expected mask");
      return reply.mask.flatMap((yes, i) => yes ? [i] : []);
    }
    await reset();
    await step(3); // Exchange
    deepStrictEqual(await request(socket, { cmd: "agent_selection" }), { agent: b });
    deepStrictEqual(await legal(b), [22, 23]);
    deepStrictEqual(await legal(c), []);
    await step(23);
    deepStrictEqual(await legal(a), [30, 31, 32, 33, 34, 35]);
    for (const agent of [a, b, c]) {
      const reply = await request(socket, { cmd: "observe", agent });
      assert("observation" in reply, "numeric observation");
      strictEqual(reply.observation.slice(-20).filter(Boolean).length, agent === a ? 4 : 0);
    }
    deepStrictEqual(await request(socket, { cmd: "step", action: 36 }), { error: "Illegal action" });
    await step(31); // Keep 0 and 2
    deepStrictEqual(await request(socket, { cmd: "agent_selection" }), { agent: b });
    await reset();
    // P1 challenges a true claim and then loses a bluffing block. P2 opens next.
    await step(0, 0, 0, 11, 22, 28, 25, 22, 29);
    deepStrictEqual(await request(socket, { cmd: "rewards" }), { rewards: { [a]: 0, [b]: -0.5, [c]: 0 } });
    deepStrictEqual(await request(socket, { cmd: "agent_selection" }), { agent: c });
    deepStrictEqual(await legal(b), []);
    await step(3, 23, 31, 1, 24, 23, 2, 23, 18, 23, 26, 22, 28, 2, 23, 3, 23);
    deepStrictEqual(await legal(a), [36, 37, 38]);
    await step(38, 4, 29);
    deepStrictEqual(await request(socket, { cmd: "agents" }), { agents: [] });
    deepStrictEqual(await request(socket, { cmd: "rewards" }), { rewards: { [a]: -1, [b]: -1, [c]: 1 } });
    const eliminated = await request(socket, { cmd: "last", agent: b });
    assert("terminated" in eliminated && eliminated.terminated, "eliminated seat ends with the table");
    strictEqual(eliminated.reward, -1.5);
    deepStrictEqual(await request(socket, { cmd: "close" }), { ok: true });
  } finally {
    socket.terminate();
    server.stop();
  }
});

await test("Hanabi: hints update only the right slots and waiting seats share the score", async () => {
  const server = new EnvServer({ port: 0, envType: "hanabi", envOptions: { numPlayers: 3 }, apiToken: "smoke-test" });
  await server.start();
  const socket = new WebSocket(`ws://127.0.0.1:${server.port}?token=smoke-test`);
  try {
    await once(socket, "open");
    const meta = await request(socket, { cmd: "env_info" });
    assert("observation_spaces" in meta, "metadata before reset");
    const [a, b, c] = meta.possible_agents;
    deepStrictEqual(meta.observation_spaces[a].shape, [222]);
    strictEqual(meta.action_spaces[b].n, 30);
    const step = async (action: number) => deepStrictEqual(await request(socket, { cmd: "step", action }), { ok: true });
    async function ones(agent: string) {
      const frame = await request(socket, { cmd: "observe", agent });
      assert("observation" in frame, "numeric observation");
      return Array.from({ length: 5 }, (_, i) => frame.observation[10 * i + 5]);
    }
    deepStrictEqual(await request(socket, { cmd: "reset", seed: 7 }), { ok: true });
    const unknown = new Array(5).fill(0.2);
    deepStrictEqual(await ones(b), unknown);
    deepStrictEqual(await request(socket, { cmd: "step", action: 10 }), { error: "Illegal action" }); // No red in B.
    await step(20); // All ones in B's hand
    deepStrictEqual(await request(socket, { cmd: "agent_selection" }), { agent: b });
    deepStrictEqual(await ones(b), [0, 1, 1, 0, 0]);
    deepStrictEqual(await ones(c), unknown);
    const waiting = await request(socket, { cmd: "action_mask", agent: a });
    assert("mask" in waiting && waiting.mask?.every(v => !v), "waiting seat has no choices");
    await step(1); // Green 1
    deepStrictEqual(await ones(b), [0, 1, 0, 0, 0.2]);
    deepStrictEqual(await request(socket, { cmd: "rewards" }), { rewards: { [a]: 1, [b]: 1, [c]: 1 } });
    const last = await request(socket, { cmd: "last", agent: a });
    assert("reward" in last && last.reward === 1 && last.info.lastResult === "Played green 1", "shared point");
    for (const action of [10, 0, 21, 5, 0, 0, 0, 0, 0, 0, 0, 0]) await step(action);
    deepStrictEqual(await request(socket, { cmd: "agents" }), { agents: [] });
    for (const agent of [a, b, c]) {
      const result = await request(socket, { cmd: "last", agent });
      assert("terminated" in result && result.terminated && result.info.score === 7, "terminal team info");
      strictEqual(result.reward, agent === a ? 6 : 7);
    }
  } finally {
    socket.terminate();
    server.stop();
  }
});

await test("Poker: extended policy slots, all-in response and a new hand after settlement", async () => {
  const server = new EnvServer({
    port: 0, envType: "poker", apiToken: "smoke-test",
    envOptions: { backend: "document", richObservations: true, extendedActions: true },
  });
  await server.start();
  const socket = new WebSocket(`ws://127.0.0.1:${server.port}?token=smoke-test`);
  try {
    await once(socket, "open");
    const meta = await request(socket, { cmd: "env_info" });
    assert("observation_spaces" in meta, "spaces available before reset");
    strictEqual(meta.env_options.backend, "document");
    const [button, blind] = meta.possible_agents;
    strictEqual(meta.action_spaces[button].n, 10);
    deepStrictEqual(meta.observation_spaces[blind].shape, [73]);
    const reset = async () => deepStrictEqual(await request(socket, { cmd: "reset", seed: 0 }), { ok: true });
    await reset();
    deepStrictEqual(await request(socket, { cmd: "agent_selection" }), { agent: button });
    const opening = await request(socket, { cmd: "observe", agent: button });
    assert("observation" in opening && opening.observation.length === 73, "rich observation");
    deepStrictEqual(await request(socket, { cmd: "step", action: 1 }), { error: "Illegal action" });
    deepStrictEqual(await request(socket, { cmd: "step", action: 9 }), { ok: true });
    const reply = await request(socket, { cmd: "action_mask", agent: blind });
    assert("mask" in reply && reply.mask, "big blind gets a response");
    deepStrictEqual(reply.mask.flatMap((yes, i) => yes ? [i] : []), [0, 2, 9]);
    deepStrictEqual(await request(socket, { cmd: "step", action: 0 }), { ok: true });
    deepStrictEqual(await request(socket, { cmd: "agents" }), { agents: [] });
    deepStrictEqual(await request(socket, { cmd: "rewards" }), { rewards: { [button]: 2, [blind]: -2 } });
    const last = await request(socket, { cmd: "last", agent: blind });
    assert("terminated" in last && last.terminated && last.info.folded && last.info.chips === 98, "folded seat's result");
    await reset();
    deepStrictEqual(await request(socket, { cmd: "observe", agent: button }), opening);
    deepStrictEqual(await request(socket, { cmd: "close" }), { ok: true });
  } finally {
    socket.terminate();
    server.stop();
  }
});

await test("Cuttle: a Seven changes the legal slots without naming the private draw in infos", async () => {
  const server = new EnvServer({ port: 0, envType: "cuttle", apiToken: "smoke-test" });
  await server.start();
  const socket = new WebSocket(`ws://127.0.0.1:${server.port}?token=smoke-test`);
  try {
    await once(socket, "open");
    const meta = await request(socket, { cmd: "env_info" });
    assert("observation_spaces" in meta, "spaces available before reset");
    const [other, actor] = meta.possible_agents;
    deepStrictEqual(meta.observation_spaces[actor].shape, [380]);
    strictEqual(meta.action_spaces[other].n, 500);
    deepStrictEqual(await request(socket, { cmd: "reset", seed: 42 }), { ok: true });
    deepStrictEqual(await request(socket, { cmd: "agent_selection" }), { agent: actor });
    deepStrictEqual(await request(socket, { cmd: "step", action: 7 }), { ok: true }); // 7S as a one-off
    deepStrictEqual(await request(socket, { cmd: "agent_selection" }), { agent: other });
    deepStrictEqual(await request(socket, { cmd: "step", action: 1 }), { ok: true }); // pass
    const last = await request(socket, { cmd: "last", agent: other });
    assert("info" in last && last.info.phase === "resolve_seven", "missing Seven response");
    strictEqual(last.info.lastAction, "Player 1 draws a card to play");
    const reply = await request(socket, { cmd: "action_mask", agent: actor });
    assert("mask" in reply && reply.mask, "Seven menu");
    deepStrictEqual(reply.mask.flatMap((yes, i) => yes ? [i] : []), [3]);
    deepStrictEqual(await request(socket, { cmd: "step", action: 3 }), { ok: true });
    const played = await request(socket, { cmd: "last", agent: actor });
    assert("info" in played && played.info.points === 2, "Seven did not score the forced card");
    deepStrictEqual(await request(socket, { cmd: "close" }), { ok: true });
  } finally {
    socket.terminate();
    server.stop();
  }
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

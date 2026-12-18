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

import { deepStrictEqual, strictEqual, throws } from "node:assert";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  createHumanAdapter, createMcpAdapter, createRLAdapter, defineGame,
  type MoveLabel, type RLPlayerOptions, type RLTransition,
} from "../core/index.js";
import { createPlayerMcpServer } from "../mcp/PlayerServer.js";
import { sealedBids, setupSealedBids, type Moves, type View } from "./fixtures/sealedBids.js";

let passed = 0;
let failed = 0;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function test(name: string, run: () => Promise<void>) {
  try {
    await run();
    passed++;
    console.log(`✓ ${name}`);
  } catch (error) {
    failed++;
    console.error(`✗ ${name}`, error);
  }
}

const game = defineGame(sealedBids);
const label: MoveLabel<View, Moves> = move => move.type === "pass" ? "Pass" : `Bid ${move.payload.card}`;
const policy: RLPlayerOptions<View, Moves> = {
  observationSize: 3,
  actionCount: 4,
  encode: ({ view }) => [view.hand[0], view.hand[1] ?? 0, view.bid ?? -1],
  // The policy's action IDs deliberately differ from display order.
  actionId: move => move.type === "pass" ? 0 : move.payload.slot + 2,
};
const accepted = { status: "accepted" };
const stale = { status: "rejected", code: "STALE_POSITION" };
const illegal = { status: "rejected", code: "ILLEGAL_MOVE" };

await test("a human menu, an MCP client and a masked policy finish one private match", async () => {
  const match = await game.create({ opponent: 4, third: 9 });
  const ui = createHumanAdapter(match.forPlayer("Alice"), label);
  const server = createPlayerMcpServer(match.forPlayer("Bob"), label);
  const rl = createRLAdapter(match.forPlayer("Cy"), policy);
  const client = new Client({ name: "player-test", version: "1.0.0" });
  const [host, remote] = InMemoryTransport.createLinkedPair();
  async function call(name: string, args = {}, isError = false) {
    const result = await client.callTool({ name, arguments: args });
    strictEqual(result.isError, isError);
    const { content, structuredContent } = result;
    assert(Array.isArray(content) && content.length === 1 && content[0].type === "text", "missing text result");
    const data = JSON.parse(content[0].text) as Record<string, unknown>;
    deepStrictEqual(structuredContent, data, "text and structured tool responses disagree");
    return data;
  }

  try {
    await server.connect(host);
    await client.connect(remote);
    const { tools } = await client.listTools();
    deepStrictEqual(tools.map(tool => tool.name), ["game_observe", "game_play"]);
    const menu = ui.observe();
    deepStrictEqual(menu.view, { hand: [2, 7], bid: null });
    deepStrictEqual(menu.choices.map(choice => choice.label), ["Bid 2", "Bid 7", "Pass"]);
    assert(Object.isFrozen(menu.choices[0]) && Object.isFrozen(menu.view.hand), "mutable UI choices");
    deepStrictEqual(await ui.play(menu.menuId, menu.choices[1].index), accepted);
    deepStrictEqual(ui.observe().choices, []);

    const bob = await call("game_observe");
    deepStrictEqual(bob, {
      player: "Bob", menuId: 1, view: { hand: [4], bid: null },
      status: { phase: "playing", activePlayers: ["Bob", "Cy"] },
      choices: [
        { index: 0, label: "Bid 4", move: { type: "bid", payload: { card: 4, slot: 0 } } },
        { index: 1, label: "Pass", move: { type: "pass" } },
      ],
    });
    const decision = { menuId: bob.menuId, index: 0 };
    await call("game_play", { ...decision, player: "Cy" }, true);
    deepStrictEqual(await call("game_play", decision), accepted);
    deepStrictEqual(await call("game_play", decision, true), stale);

    const frame = rl.observe();
    deepStrictEqual(frame.observation, [9, 0, -1]);
    deepStrictEqual(frame.actionMask, [true, false, true, false]);
    assert(!frame.terminated && !frame.truncated && frame.reward === 0, "premature reward or termination");
    const scores = [0, 100, frame.observation[0], 100];
    const best = scores.reduce((a, b, i) => frame.actionMask[i] && b > scores[a] ? i : a, 0);
    deepStrictEqual(await rl.play(frame.menuId, best), accepted);

    const final = { phase: "finished", winners: ["Cy"] };
    deepStrictEqual(ui.observe().status, final);
    const last = await call("game_observe");
    deepStrictEqual(last.status, final);
    deepStrictEqual(last.choices, []);
    const end = rl.observe();
    assert(end.terminated && !end.actionMask.some(Boolean) && end.reward === 1, "policy missed the win");
    deepStrictEqual(await rl.play(end.menuId, best), illegal);
    deepStrictEqual(match.state.bids, { Alice: 7, Bob: 4, Cy: 9 });
    deepStrictEqual(match.engine.history.filter(action => action.type === "game:play")
      .map(action => action.payload.player), ["Alice", "Bob", "Cy"]);
  } finally {
    await client.close();
    await server.close();
  }
});

await test("all three adapters submit the same declared command as direct play", async () => {
  const base = await game.create({ opponent: 4 });
  const copies = [base.fork(), game.restore(base.snapshot()), base.fork()];
  const ui = createHumanAdapter(copies[0].forPlayer("Alice"));
  const mcp = createMcpAdapter(copies[1].forPlayer("Alice"));
  const rl = createRLAdapter(copies[2].forPlayer("Alice"), policy);
  const menu = ui.observe();
  const model = await mcp.callTool("game_observe");
  assert(!model.isError, "MCP observation failed");
  deepStrictEqual(model.structuredContent, menu);
  deepStrictEqual(await ui.play(menu.menuId, 1), accepted);
  const response = await mcp.callTool("game_play", { menuId: model.structuredContent.menuId, index: 1 });
  deepStrictEqual(response.structuredContent, accepted);
  deepStrictEqual(await rl.play(rl.observe().menuId, 3), accepted);
  await base.play("Alice", { type: "bid", payload: { slot: 1, card: 7 } });
  for (const copy of copies) {
    deepStrictEqual(copy.state, base.state);
    deepStrictEqual(copy.engine.history.at(-1)?.payload, base.engine.history.at(-1)?.payload);
    deepStrictEqual(copy.observe("Bob"), base.observe("Bob"));
  }
});

await test("hidden changes preserve all menus; visible changes cannot silently remap choices", async () => {
  const match = await game.create({ opponent: 1 });
  const seat = match.forPlayer("Alice");
  const ui = createHumanAdapter(seat);
  const rl = createRLAdapter(seat, policy);
  const mcp = createMcpAdapter(seat);
  const first = ui.observe();
  const input = rl.observe();
  const tools = await mcp.callTool("game_observe");
  assert(!tools.isError, "MCP observation failed");
  await match.engine.dispatch("game:setPosition", { value: setupSealedBids({ opponent: 8 }) });
  deepStrictEqual(ui.observe(), first);
  deepStrictEqual(rl.observe(), input);
  deepStrictEqual(await mcp.callTool("game_observe"), tools);
  const next = match.state;
  next.hands.Alice = [7, 2];
  await match.engine.dispatch("game:setPosition", { value: next });
  const history = match.engine.history.length;
  // Even "pass" is still legal but was chosen from a different hand.
  deepStrictEqual(await rl.play(input.menuId, 0), stale);
  const args = { menuId: tools.structuredContent.menuId, index: 0 };
  deepStrictEqual((await mcp.callTool("game_play", args)).structuredContent, stale);
  const updated = ui.observe();
  assert(updated.menuId !== first.menuId, "changed menu reused an ID");
  deepStrictEqual(await ui.play(first.menuId, 0), stale);
  strictEqual(match.engine.history.length, history);
  deepStrictEqual(await ui.play(updated.menuId, 0), accepted);
  strictEqual(match.state.bids.Alice, 7);
});

await test("noninteger, masked, unissued and injected decisions never reach the Engine", async () => {
  const match = await game.create({ opponent: 6 });
  const seat = match.forPlayer("Bob");
  const ui = createHumanAdapter(seat);
  const rl = createRLAdapter(seat, policy);
  const mcp = createMcpAdapter(seat);
  const events: string[] = [];
  match.engine.on("*", event => events.push(event.type));
  deepStrictEqual(await ui.play(1, 0), stale);
  const { menuId } = ui.observe();
  for (const index of [-1, 0.5, 2, NaN, Infinity]) deepStrictEqual(await ui.play(menuId, index), illegal);
  const frame = rl.observe();
  for (const index of [1, 3, 4]) deepStrictEqual(await rl.play(frame.menuId, index), illegal);
  const model = await mcp.callTool("game_observe");
  assert(!model.isError, "MCP observation failed");
  const valid = { menuId: model.structuredContent.menuId, index: 0 };
  for (const args of [{}, { index: 0 }, { ...valid, index: "0" }, { ...valid, index: 0.5 },
    { ...valid, player: "Alice" }, { ...valid, move: { type: "pass" } }]) {
    strictEqual((await mcp.callTool("game_play", args)).isError, true);
  }
  strictEqual((await mcp.callTool("game_observe", { player: "Alice" })).isError, true);
  strictEqual((await mcp.callTool("game:setState", valid)).isError, true);
  deepStrictEqual(events, []);
  deepStrictEqual((await mcp.callTool("game_play", valid)).structuredContent, accepted);
  strictEqual(match.state.bids.Bob, 6);
});

await test("a menu cannot be submitted twice during a commit that leaves the view unchanged", async () => {
  const match = await defineGame({
    ...sealedBids,
    moves: { ...sealedBids.moves, pass: {
      apply: ({ state }) => ({ ...state, deck: [...state.deck, "hidden"] }),
    } },
  }).create({ opponent: 3 });
  const ui = createHumanAdapter(match.forPlayer("Bob"));
  const { menuId } = ui.observe();
  let duplicate: ReturnType<typeof ui.play> | undefined;
  match.engine.once("engine:action", () => { duplicate = ui.play(menuId, 1); });
  deepStrictEqual(await ui.play(menuId, 1), accepted);
  deepStrictEqual(await duplicate, { status: "rejected", code: "BUSY" });
  deepStrictEqual(await ui.play(menuId, 1), stale);
  strictEqual(match.state.deck.length, 2);
  assert(ui.observe().menuId !== menuId, "a successful command must consume the menu");
});

await test("private rule and formatter diagnostics stay out of adapter results", async () => {
  const match = await defineGame({
    ...sealedBids,
    rules: [{
      name: "sealed",
      resolve({ state, move, reject }) {
        if (move.type === "pass") throw new Error(state.deck[0]);
        return reject(state.deck[0]);
      },
    }],
  }).create({ opponent: 8 });
  const seat = match.forPlayer("Alice");
  const ui = createHumanAdapter(seat);
  const rl = createRLAdapter(seat, policy);
  const mcp = createMcpAdapter(seat);
  const observation = await mcp.callTool("game_observe");
  assert(!observation.isError, "MCP observation failed");
  const id = observation.structuredContent.menuId;
  const before = match.engine.session.saveToBase64();
  deepStrictEqual(await ui.play(ui.observe().menuId, 0), illegal);
  deepStrictEqual(await rl.play(rl.observe().menuId, 0), { status: "failed" });
  for (const index of [0, 2]) {
    const reply = await mcp.callTool("game_play", { menuId: id, index });
    assert(reply.isError && !JSON.stringify(reply).includes("secret-8"), "rule leaked through tool output");
    deepStrictEqual(reply.structuredContent, index === 0 ? illegal : { status: "failed" });
  }
  const brokenLabel = () => { throw new Error("secret-label"); };
  throws(createHumanAdapter(seat, brokenLabel).observe, /^Error: Move label unavailable\.$/);
  throws(createRLAdapter(seat, { ...policy, encode: brokenLabel }).observe, /^Error: RL encoding unavailable\.$/);
  const broken = createMcpAdapter(seat, brokenLabel);
  const result = await broken.callTool("game_observe");
  assert(result.isError && !JSON.stringify(result).includes("secret-label"), "formatter error leaked");
  strictEqual(match.engine.session.saveToBase64(), before);
});

await test("RL encoding enforces fixed shapes, finite values and one command per action", async () => {
  const match = await game.create({ opponent: 3 });
  const seat = match.forPlayer("Alice");
  const bad = (overrides: Partial<RLPlayerOptions<View, Moves>>) =>
    () => createRLAdapter(seat, { ...policy, ...overrides }).observe();
  throws(bad({ actionCount: 1.5 }), /positive integers/);
  throws(bad({ encode: () => [1] }), /features/);
  throws(bad({ encode: () => [0, -Infinity, 1] }), /finite/);
  throws(bad({ reward: () => NaN }), /finite/);
  for (const id of [-1, 0.5, 1, 4]) throws(bad({ actionId: () => id }), /unique integers/);
  const values = [1, 2, 3];
  const rl = createRLAdapter(seat, { ...policy, encode: () => values, actionId: undefined, reward: () => 0.25 });
  const frame = rl.observe();
  values[0] = 9;
  deepStrictEqual(frame.observation, [1, 2, 3]);
  deepStrictEqual(frame.actionMask, [true, true, true, false]);
  strictEqual(frame.reward, 0.25);
  assert(Object.isFrozen(frame.observation) && Object.isFrozen(frame.actionMask), "mutable policy inputs");
  deepStrictEqual(await rl.play(frame.menuId, 1), accepted);
  strictEqual(match.state.bids.Alice, 7);
});

await test("fromStart includes setup once; reward and info share a frozen seat transition", async () => {
  const match = await game.create({ opponent: 9 });
  try {
    const alice = match.forPlayer("Alice");
    let scored: RLTransition<View, Moves> | undefined;
    const rl = createRLAdapter(alice, {
      ...policy,
      reward(transition) {
        scored = transition;
        return transition.before ? 0 : 2;
      },
      info(transition) {
        strictEqual(transition, scored);
        assert(Object.isFrozen(transition), "transition is mutable");
        return { opening: !transition.before };
      },
    }, { fromStart: true });
    const first = rl.observe();
    strictEqual(first.reward, 2);
    deepStrictEqual(first.info, { opening: true });
    deepStrictEqual(await rl.play(first.menuId, 3), accepted);
    strictEqual(rl.observe().reward, 0);
    deepStrictEqual(rl.observe().info, { opening: false });
    await match.play("Bob", match.observe("Bob").legalMoves[0]);
    strictEqual(createRLAdapter(alice, policy).observe().reward, 0);
    strictEqual(createRLAdapter(alice, policy, { fromStart: true }).observe().reward, -1);
  } finally {
    await match.close();
  }
});

await test("a waiting policy sees a later loss or draw when another seat finishes", async () => {
  for (const opponent of [7, 9]) {
    const match = await game.create({ opponent });
    const rl = createRLAdapter(match.forPlayer("Alice"), policy);
    deepStrictEqual(await rl.play(rl.observe().menuId, 3), accepted);
    const waiting = rl.observe();
    assert(!waiting.terminated && !waiting.actionMask.some(Boolean) && !waiting.reward, "waiting isn't terminal");
    await match.play("Bob", match.observe("Bob").legalMoves[0]);
    const end = rl.observe();
    assert(end.terminated && !end.actionMask.some(Boolean), "no terminal frame for waiting player");
    strictEqual(end.reward, opponent === 7 ? 0 : -1);
  }
});

console.log(`\n${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);

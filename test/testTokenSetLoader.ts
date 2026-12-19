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

import { deepStrictEqual, throws } from "node:assert/strict";
import { defineGame } from "../core/index.js";
import { loadTokenSetJSON, parseTokenSetObject } from "../core/loaders/tokenSetLoader.js";

let passed = 0;
let failed = 0;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
    passed++;
    console.log(`✓ ${name}`);
  } catch (error) {
    failed++;
    console.error(`✗ ${name}`);
    console.error(`  ${error instanceof Error ? error.message : String(error)}`);
  }
}

await test("parseTokenSetObject normalizes token sets", () => {
  const parsed = parseTokenSetObject({
    name: "  Test Set ",
    kind: "card",
    tokens: [{ id: "ace", suit: "spades", rank: "A" }],
  });
  assert(parsed.name === "Test Set", "name should be trimmed");
  assert(parsed.kind === "card", "kind should be retained");
  assert(parsed.tokens.length === 1 && parsed.tokens[0].group === "spades",
    "token suit should normalize into group");
});

await test("parseTokenSetObject rejects duplicate explicit token IDs", () => {
  let message = "";
  try {
    parseTokenSetObject({ tokens: [{ id: "duplicate" }, { id: "duplicate" }] });
  } catch (error) {
    message = error instanceof Error ? error.message : String(error);
  }
  assert(message === "Duplicate token ID: duplicate", "duplicate explicit IDs should fail clearly");
});

await test("parseTokenSetObject generates deterministic IDs for missing IDs", () => {
  const input = {
    kind: "Card",
    tokens: [
      { group: "Spades", label: "Ace" },
      { group: "Spades", label: "Ace" },
      { group: "Hearts", label: "King" },
    ],
  };
  const first = parseTokenSetObject(input).tokens.map(token => token.id);
  const second = parseTokenSetObject(input).tokens.map(token => token.id);
  assert(first.join(",") === "card-spades-ace,card-spades-ace-2,card-hearts-king",
    `missing IDs should use stable slugs, got ${first.join(",")}`);
  assert(first.join(",") === second.join(","), "generated IDs should be deterministic");
});

await test("loaded sets are isolated JSON positions with stable IDs on both backends", async () => {
  const meta = { values: [3] };
  const set = parseTokenSetObject({ kind: "coin", tokens: [
    { label: "Gold", meta }, { label: "Gold", id: "coin--gold" },
  ] });
  meta.values.push(4);
  deepStrictEqual(set.tokens.map(t => t.id), ["coin--gold-2", "coin--gold"]);
  deepStrictEqual(set.tokens[0].meta.values, [3]);
  throws(() => set.tokens[0].meta.values.push(5), TypeError);
  throws(() => parseTokenSetObject({ tokens: [{ meta: { cost: NaN } }] }), /tokens\[0\]\.meta\.cost/);
  const game = defineGame({
    id: "coins", setup: () => set,
    moves: { draw: { apply: ({ state }) => ({ ...state, tokens: state.tokens.slice(1) }) } },
  });
  for (const backend of ["document", "memory"] as const) {
    const match = await game.create(undefined, { backend, record: true, seed: 8 });
    deepStrictEqual(match.state, set);
    await match.play("A", { type: "draw" });
    const replay = await game.replay(match.exportRecord());
    deepStrictEqual(replay.state.tokens, [set.tokens[1]]);
    await replay.close();
    await match.close();
  }
});

await test("loadTokenSetJSON uses the supplied fetch implementation", async () => {
  let requested = "";
  const parsed = await loadTokenSetJSON("https://example.test/set.json", async url => {
    requested = String(url);
    return {
      ok: true,
      status: 200,
      statusText: "OK",
      json: async () => ({ tokens: [{ id: "one" }] }),
    } as Response;
  });
  assert(requested === "https://example.test/set.json", "loader should request the supplied URL");
  assert(parsed.tokens[0].id === "one", "loader should parse the fetched JSON");
});

await test("loadTokenSetJSON defaults to global fetch", async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = (async () => ({
      ok: true,
      status: 200,
      statusText: "OK",
      json: async () => ({ tokens: [{ id: "global" }] }),
    }) as Response) as typeof fetch;
    const parsed = await loadTokenSetJSON("https://example.test/global.json");
    assert(parsed.tokens[0].id === "global", "loader should use global fetch by default");
  } finally {
    globalThis.fetch = original;
  }
});

await test("loadTokenSetJSON reports unavailable fetch clearly", async () => {
  const original = globalThis.fetch;
  try {
    (globalThis as any).fetch = undefined;
    let message = "";
    try {
      await loadTokenSetJSON("https://example.test/missing.json");
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    assert(message === "No fetch implementation available",
      "unavailable fetch should produce the documented error");
  } finally {
    (globalThis as any).fetch = original;
  }
});

await test("loadTokenSetJSON reports non-OK responses clearly", async () => {
  let message = "";
  try {
    await loadTokenSetJSON("https://example.test/not-found.json", async () => ({
      ok: false,
      status: 404,
      statusText: "Not Found",
    }) as Response);
  } catch (error) {
    message = error instanceof Error ? error.message : String(error);
  }
  assert(message === "Failed to load token set: https://example.test/not-found.json",
    "non-OK response should produce the documented error");
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

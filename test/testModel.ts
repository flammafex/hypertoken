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

import { deepStrictEqual, notStrictEqual, ok, strictEqual, throws } from "node:assert/strict";
import { defineGame, type GameBackend, type GameRandom } from "hypertoken-monorepo";
import {
  compose, draw, drawPool, loadTokenSetJSON, ordered, parseTokenSetObject, split, token, transfer, zones,
  type ParsedTokenSet, type TokenSetInput, type Zones,
} from "hypertoken-monorepo/model";
import { finish, test } from "./referenceGame.js";

function assertFrozen(value: unknown): void {
  if (value === null || typeof value !== "object") return;
  ok(Object.isFrozen(value));
  for (const field of Object.values(value)) assertFrozen(field);
}

function ids(items: readonly { readonly id: string }[]): string[] {
  return items.map(item => item.id);
}

await test("token keeps the exact supplied ID and detaches a deeply frozen JSON object", () => {
  const data = { label: "Ore", meta: { values: [1, 2] } };
  const piece = token(" Ore:α ", data);
  deepStrictEqual(token("empty"), { id: "empty", data: {} });
  strictEqual(piece.id, " Ore:α ");
  notStrictEqual(piece.data, data);
  notStrictEqual(piece.data.meta, data.meta);
  data.meta.values.push(3);
  deepStrictEqual(piece.data.meta.values, [1, 2]);
  assertFrozen(piece);
  strictEqual(Object.getPrototypeOf(piece), Object.prototype);
  deepStrictEqual(JSON.parse(JSON.stringify(piece)), piece);
  const coin = token("coin", { value: 2 });
  strictEqual(coin.data.value, 2);
  throws(() => {
    // @ts-expect-error Token data is readonly through the public type as well.
    coin.data.value = 3;
  }, TypeError);
});

await test("token rejects malformed IDs and data that cannot be stored as a position", () => {
  for (const id of ["", " \t", 42, null]) {
    throws(() => token(id as string), /Token ID must be a nonblank string/);
  }
  throws(() => token("\uD800"), /well-formed Unicode/);
  throws(() => token("bad", null as never), /plain JSON object/);
  throws(() => token("bad", []), /plain JSON object/);
  throws(() => token("bad", new Date(0)), /plain JSON object/);
  throws(() => token("bad", { nested: { x: NaN } }), /nested\.x/);
  throws(() => token("bad", { wide: Number.MAX_SAFE_INTEGER }), /document number range/);
  throws(() => token("bad", { ["__proto__"]: 1 }), /unsupported document key/);
  const cycle: { self?: object } = {};
  cycle.self = cycle;
  throws(() => token("bad", cycle), /acyclic JSON data/);
  let getterCalls = 0;
  throws(() => token("bad", { get x() { getterCalls++; return 1; } }), /JSON data properties/);
  strictEqual(getterCalls, 0);
});

await test("compose and split produce only immediate provenance without editing their inputs", () => {
  const first = token("ore:1", { label: "Ore" });
  const second = token("ore:2", { label: "Ore" });
  const output = { id: "bar:1", data: { label: "Bar", weights: [2] } };
  const bar = compose([second, first], output);
  const pieces = split(bar, [token("piece:1", { weight: 1 }), token("piece:2", { weight: 1 })]);
  const rebuilt = compose(pieces, token("bar:2"));
  deepStrictEqual(bar, { ...output, _mergedFrom: ["ore:2", "ore:1"] });
  output.data.weights[0] = 99;
  deepStrictEqual(bar.data.weights, [2]);
  deepStrictEqual(pieces, [
    { id: "piece:1", data: { weight: 1 }, _splitFrom: "bar:1" },
    { id: "piece:2", data: { weight: 1 }, _splitFrom: "bar:1" },
  ]);
  deepStrictEqual(rebuilt, { id: "bar:2", data: {}, _mergedFrom: ["piece:1", "piece:2"] });
  deepStrictEqual(first, { id: "ore:1", data: { label: "Ore" } });
  assertFrozen(bar);
  assertFrozen(pieces);
  assertFrozen(rebuilt);
});

await test("compose and split reject empty, repeated, reused and malformed IDs or outputs", () => {
  const a = token("a"), b = token("b");
  throws(() => compose([], b), /at least one parent/);
  throws(() => compose([a, a], b), /Duplicate item ID: "a"/);
  throws(() => compose([a], a), /reuses a parent ID: "a"/);
  throws(() => compose([a], { id: " ", data: {} }), /nonblank string/);
  throws(() => split(a, []), /at least one output/);
  throws(() => split(a, [b, b]), /Duplicate item ID: "b"/);
  throws(() => split(a, [b, a]), /reuses a parent ID: "a"/);
  throws(() => split(a, [{ id: "b", data: [] }]), /plain JSON object/);
});

await test("ordered collections and draws preserve order and detach nested values", () => {
  const input = ["a", "b", "c"].map(id => ({ id, meta: { values: [id] } }));
  const initial = ordered(input);
  const { drawn, rest } = draw(input, 2);
  deepStrictEqual(ids(initial), ["a", "b", "c"]);
  deepStrictEqual(ids(drawn), ["a", "b"]);
  deepStrictEqual(ids(rest), ["c"]);
  deepStrictEqual(draw(input), { drawn: [input[0]], rest: input.slice(1) });
  deepStrictEqual(draw(input, 0), { drawn: [], rest: initial });
  input[0].meta.values.push("new");
  input.reverse();
  deepStrictEqual(drawn[0].meta.values, ["a"]);
  assertFrozen(initial);
  assertFrozen(draw(initial, 2));
});

await test("collections reject malformed items, invalid JSON and draws that cannot be met", () => {
  throws(() => ordered([{ id: "a" }, { id: "a" }]), /Duplicate item ID/);
  throws(() => ordered([{} as never]), /own ID/);
  throws(() => ordered([{ id: 5 } as never]), /nonblank string/);
  throws(() => ordered([{ id: "a", value: undefined }]), /acyclic JSON data/);
  throws(() => ordered(new Array(1)), /dense arrays/);
  throws(() => ordered({} as never), /must be an array/);
  for (const count of [-1, 0.5, NaN, Infinity, 2]) {
    throws(() => draw([token("a")], count), /Draw count/);
  }
  throws(() => draw([]), /Draw count/);
});

await test("zone transfers select by ID and append without reordering other items", () => {
  const ore = (id: string) => ({ id, label: "Ore", values: [id] });
  const input = { hand: [ore("a"), ore("b"), ore("c")], table: [ore("d"), ore("e")], spare: [ore("f")] };
  const initial = zones(input);
  const next = transfer(input, "hand", "table", "b");
  deepStrictEqual(ids(initial.hand), ["a", "b", "c"]);
  deepStrictEqual(ids(next.hand), ["a", "c"]);
  deepStrictEqual(ids(next.table), ["d", "e", "b"]);
  deepStrictEqual(ids(next.spare), ["f"]);
  deepStrictEqual(ids(input.hand), ["a", "b", "c"]);
  deepStrictEqual(ids(input.table), ["d", "e"]);
  input.hand[1].values[0] = "mutated";
  deepStrictEqual(next.table[2].values, ["b"]);
  assertFrozen(initial);
  assertFrozen(next);
});

await test("zones reject duplicate IDs, missing zones, and stale or malformed choices", () => {
  const a = token("a");
  const original = zones({ hand: [a], table: [] });
  const next = transfer(original, "hand", "table", a.id);
  throws(() => zones({ hand: [a], table: [a] }), /Duplicate item ID/);
  throws(() => zones({ " ": [a] }), /Zone name/);
  throws(() => zones({ hand: a } as never), /must be an array/);
  throws(() => transfer(next, "hand", "table", a.id), /not in zone "hand"/);
  throws(() => transfer(next, "table", "table", a.id), /two different zones/);
  throws(() => transfer(next, "table", "constructor" as never, a.id), /existing source and destination/);
  throws(() => transfer(next, "table", "hand", ""), /Item ID/);
  throws(() => transfer(next, "table", "hand", "\uD800"), /well-formed Unicode/);
});

await test("token-set exports work with pools and pooling uses only a supplied shuffle", async () => {
  const input: TokenSetInput = { kind: "ore", tokens: [{ label: "Ore" }, { label: "Ore" }] };
  const parsed: ParsedTokenSet = parseTokenSetObject(input);
  const loaded = await loadTokenSetJSON("https://example.test/ores.json", async url => {
    strictEqual(url, "https://example.test/ores.json");
    return new Response(JSON.stringify(input));
  });
  deepStrictEqual(loaded, parsed);
  deepStrictEqual(parsed.tokens.map(piece => piece.label), ["Ore", "Ore"]);
  notStrictEqual(parsed.tokens[0].id, parsed.tokens[1].id);
  const pile = [[parsed.tokens[0]], [parsed.tokens[1]]];
  let shuffles = 0;
  const random: GameRandom = {
    next() { throw new Error("Unexpected next"); },
    int() { throw new Error("Unexpected int"); },
    shuffle(items) {
      shuffles++;
      return [...items].reverse();
    },
  };
  deepStrictEqual(drawPool(pile), parsed.tokens);
  strictEqual(shuffles, 0);
  throws(() => drawPool([parsed.tokens, loaded.tokens], random), /Duplicate item ID/);
  throws(() => drawPool([token("a")] as never, random), /must be an array/);
  strictEqual(shuffles, 0);
  const shuffled = drawPool(pile, random);
  strictEqual(shuffles, 1);
  deepStrictEqual(ids(shuffled), ids(parsed.tokens).reverse());
  deepStrictEqual(pile.flat(), parsed.tokens);
  notStrictEqual(shuffled[1], parsed.tokens[0]);
  assertFrozen(shuffled);
  throws(() => drawPool(pile, { ...random, shuffle: items => [items[0], items[0]] }), /permutation/);
});

const marketSet = parseTokenSetObject({
  kind: "market",
  tokens: Array.from({ length: 7 }, (_, index) => ({ id: `ore:${index}`, label: "Ore" })),
});

type Piece = ParsedTokenSet["tokens"][number];
type MarketZones = Zones<Piece, "stock" | "hand" | "played">;
type Market = { areas: MarketZones };
type Moves = { sell: { id: string } };
const market = defineGame<Market, Moves>({
  id: "model-market-fixture",
  setup(_, { random }) {
    const cards = marketSet.tokens;
    const { drawn, rest } = draw(drawPool([cards.slice(0, 3), cards.slice(3)], random), 3);
    return { areas: zones({ stock: rest, hand: drawn, played: [] }) };
  },
  moves: {
    sell: {
      validate: ({ state }, { id }) => state.areas.hand.some(piece => piece.id === id),
      apply({ state, random }, { id }) {
        const { hand, stock, played } = transfer(state.areas, "hand", "played", id);
        if (stock.length === 0) return { areas: zones({ hand, stock, played }) };
        const { drawn, rest } = draw(drawPool([stock], random));
        return { areas: zones({ hand: ordered([...hand, ...drawn]), stock: rest, played }) };
      },
    },
  },
});

async function playMarket(backend: GameBackend, seed: number) {
  const match = await market.create(undefined, { backend, seed, record: true });
  try {
    const initial = match.state;
    const initialRecord = match.exportRecord();
    notStrictEqual(initialRecord.initial.cursor, seed);
    deepStrictEqual(initial.areas.hand.map(piece => piece.label), ["Ore", "Ore", "Ore"]);
    const expectedIds = ids(marketSet.tokens).sort();
    const trace = [initial];
    const playedIds: string[] = [];
    for (let turn = 0; turn < expectedIds.length; turn++) {
      const before = trace[turn].areas;
      const chosen = before.hand[before.hand.length > 1 ? 1 : 0];
      const move = { type: "sell", payload: { id: chosen.id } } as const;
      deepStrictEqual(await match.playChecked("seller", move), { status: "accepted", appliedRules: [] });
      playedIds.push(chosen.id);
      const after = match.state;
      const kept = before.hand.filter(piece => piece.id !== chosen.id);
      deepStrictEqual(after.areas.hand.slice(0, kept.length), kept);
      deepStrictEqual(ids(after.areas.played), playedIds);
      deepStrictEqual(ids(Object.values(after.areas).flat()).sort(), expectedIds);
      trace.push(after);
      if (turn === 0) {
        const firstRecord = match.exportRecord();
        notStrictEqual(firstRecord.decisions[0].after.cursor, initialRecord.initial.cursor);
        const stale = await match.playChecked("seller", move);
        ok(stale.status === "rejected" && stale.code === "ILLEGAL_MOVE");
        deepStrictEqual(match.state, after);
        deepStrictEqual(match.exportRecord(), firstRecord);
      }
    }
    deepStrictEqual(match.state.areas.hand, []);
    deepStrictEqual(match.state.areas.stock, []);
    const record = match.exportRecord();
    strictEqual(record.decisions.length, expectedIds.length);
    const replayed = await market.replay(JSON.parse(JSON.stringify(record)));
    try {
      deepStrictEqual(replayed.state, match.state);
      deepStrictEqual(replayed.exportRecord(), record);
    } finally {
      await replayed.close();
    }
    return { trace, record };
  } finally {
    await match.close();
  }
}

// Repeat each fixed seed on both stores: 24 seeds × 2 backends = 48 worked episodes.
const seeds = [0, 1, 2, 3, 7, 11, 13, 17, 23, 31, 42, 64, 99, 123, 255, 256, 1024, 4096,
  65_535, 65_536, 1_234_567, 0x7fff_ffff, 0x8000_0000, 0xffff_ffff];
for (const seed of seeds) {
  let document: Awaited<ReturnType<typeof playMarket>>;
  await test(`model market: document seed ${seed} plays, records and replays`, async () => {
    document = await playMarket("document", seed);
  });
  await test(`model market: memory seed ${seed} matches document play and replay`, async () => {
    deepStrictEqual(await playMarket("memory", seed), document);
  });
}

finish();

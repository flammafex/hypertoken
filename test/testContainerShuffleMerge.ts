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

import { Chronicle } from "../core/Chronicle.js";
import { Engine } from "../engine/Engine.js";
import { Stack } from "../core/Stack.js";
import { Source } from "../core/Source.js";
import { Space } from "../core/Space.js";
import { Token } from "../core/Token.js";
import { IPlacementCRDT, IToken } from "../core/types.js";

let passed = 0;
let failed = 0;

function test(name: string, fn: () => void): void {
  try {
    fn();
    passed++;
    console.log(`✓ ${name}`);
  } catch (err) {
    failed++;
    console.error(`✗ ${name}`);
    console.error(`  ${err instanceof Error ? err.message : String(err)}`);
  }
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function token(id: string): Token {
  return new Token({ id, label: id, text: id });
}

function ids(items: readonly { id: string }[]): string[] {
  return items.map(item => item.id);
}

function entryIds(items: readonly { _entryId?: string }[]): string[] {
  return items.map(item => item._entryId ?? "missing-entry-id");
}

function sortedIds(items: readonly { id: string }[]): string[] {
  return ids(items).sort();
}

function mergeBoth(a: Chronicle, b: Chronicle): void {
  a.merge(b);
  b.merge(a);
}

function assertConverged(a: readonly { id: string }[], b: readonly { id: string }[], message: string): void {
  const ordered = (items: readonly { id: string; _entryId?: string }[]) =>
    items.map(item => item._entryId ?? item.id).join(",");
  assert(ordered(a).length === ordered(b).length && ordered(a) === ordered(b),
    `${message}: A=[${ordered(a)}] B=[${ordered(b)}]`);
}

function makeStack(session: Chronicle, names: string[]): Stack {
  return new Stack(session, names.map(token));
}

function plainToken(id: string): IToken {
  return { id, label: id, group: null, text: id, meta: {}, char: "", kind: "card", index: 0 };
}

function migratedLegacyEngine(): Engine {
  const sourceStack1 = new Stack(new Chronicle(), [plainToken("duplicate"), plainToken("left")]);
  const sourceStack2 = new Stack(new Chronicle(), [plainToken("duplicate"), plainToken("right")]);
  const legacy = new Chronicle({
    stack: { stack: [plainToken("one"), plainToken("two")], drawn: [], discards: [] },
    zones: {
      table: [
        { id: "p1", tokenId: "one", tokenSnapshot: plainToken("one"), x: 0, y: 0,
          faceUp: true, label: null, ts: 1, reversed: false, tags: [] },
        { id: "p2", tokenId: "two", tokenSnapshot: plainToken("two"), x: 1, y: 0,
          faceUp: true, label: null, ts: 2, reversed: false, tags: [] },
      ],
    },
    source: {
      stackIds: ["legacy-left", "legacy-right"],
      tokens: [plainToken("duplicate"), plainToken("left"), plainToken("duplicate"), plainToken("right")],
      burned: [], seed: null, reshufflePolicy: { threshold: null, mode: "auto" },
    },
  });
  const engine = new Engine();
  engine.session = legacy;
  engine.space = new Space(legacy);
  engine.stack = new Stack(legacy, [], { autoInit: false });
  engine.source = new Source(legacy, [], { autoInit: false });
  engine.migrateLegacyContainers({ sourceBindings: [
    { stackId: "legacy-left", stack: sourceStack1 },
    { stackId: "legacy-right", stack: sourceStack2 },
  ] });
  return engine;
}

test("Stack shuffle converges with a concurrent draw", () => {
  const base = new Chronicle();
  const baseStack = makeStack(base, ["a", "b", "c", "d", "e"]);
  const baseEntryIds = baseStack.tokens.map(card => card._entryId!);
  const a = base.fork();
  const b = base.fork();
  const stackA = new Stack(a, [], { autoInit: false });
  const stackB = new Stack(b, [], { autoInit: false });

  stackA.shuffle(17);
  const drawn = stackB.draw() as IToken;
  mergeBoth(a, b);

  assertConverged(stackA.tokens, stackB.tokens, "stack peers should converge");
  const expectedStackIds = baseEntryIds.filter(id => id !== drawn._entryId).sort();
  assert(stackA.tokens.map(card => card._entryId!).sort().join(",") === expectedStackIds.join(","),
    "stack merge should preserve exact membership");
  assert(!stackA.tokens.some(card => card._entryId === drawn._entryId),
    "the drawn entry should not be resurrected by shuffle");
});

test("Stack shuffle converges with a concurrent insert and remains seeded", () => {
  const base = new Chronicle();
  const original = makeStack(base, ["a", "b", "c", "d"]);
  const expected = ids(original.tokens);
  const a = base.fork();
  const b = base.fork();
  const stackA = new Stack(a, [], { autoInit: false });
  const stackB = new Stack(b, [], { autoInit: false });

  stackA.shuffle(23);
  stackB.insertAt(token("inserted"), 0);
  mergeBoth(a, b);

  assertConverged(stackA.tokens, stackB.tokens, "shuffle and insert should converge");
  assert(sortedIds(stackA.tokens).join(",") === [...expected, "inserted"].sort().join(","),
    "shuffle must not lose the concurrently inserted membership");

  const local = new Stack(new Chronicle(), [token("1"), token("2"), token("3"), token("4")]);
  local.shuffle(99);
  const firstOrder = ids(local.tokens);
  local.reset().shuffle(99);
  assert(ids(local.tokens).join(",") === firstOrder.join(","), "seeded Stack shuffle should be repeatable");
});

test("Source shuffle and auto-reshuffle converge with draw and add", () => {
  const base = new Chronicle();
  const firstStack = makeStack(new Chronicle(), ["a", "b", "c"]);
  new Source(base, [firstStack]).reshuffleWhen(2);
  const a = base.fork();
  const b = base.fork();
  const sourceA = new Source(a, [], { autoInit: false });
  const sourceB = new Source(b, [], { autoInit: false });

  sourceA.shuffle(31);
  sourceB.draw(1);
  sourceB.addStack(makeStack(new Chronicle(), ["added-1", "added-2"]));
  mergeBoth(a, b);

  assertConverged(sourceA.tokens, sourceB.tokens, "source peers should converge");
  assert(sourceA.tokens.some(card => card.id === "added-1"), "added source entry should survive");
  assert(sourceA.tokens.some(card => card.id === "added-2"), "added source entry should survive");

  const localStack = makeStack(new Chronicle(), ["x", "y", "z"]);
  const localSource = new Source(new Chronicle(), [localStack]);
  localSource.shuffle(41);
  const sourceOrder = ids(localSource.tokens);
  localSource.reset().shuffle(41);
  assert(ids(localSource.tokens).join(",") === sourceOrder.join(","), "seeded Source shuffle should be repeatable");
});

test("Source removal uses entry and stack identities after reorder and earlier deletion", () => {
  const base = new Chronicle();
  const s1 = makeStack(new Chronicle(), ["duplicate", "s1"]);
  const s2 = makeStack(new Chronicle(), ["duplicate", "s2"]);
  const s3 = makeStack(new Chronicle(), ["duplicate", "s3"]);
  const source = new Source(base, [s1, s2, s3]);
  const s1SourceId = source.inspect().stackIds[0];
  const initialEntries = source.tokens.map(entry => ({
    entryId: entry._entryId!,
    stackId: entry._sourceStackId,
  }));
  source.shuffle(7);
  const drawn = source.draw() as IToken;
  source.removeStack(s1);

  const expectedAfterFirstRemoval = initialEntries
    .filter(entry => entry.stackId !== s1SourceId && entry.entryId !== drawn._entryId)
    .map(entry => entry.entryId)
    .sort();
  assert(source.tokens.map(entry => entry._entryId!).sort().join(",") === expectedAfterFirstRemoval.join(","),
    "source removal should preserve exact remaining entry membership");
  assert(source.tokens.every(entry => entry._sourceStackId !== s1SourceId),
    "removing the first stack must remove only its copied entries");
  assert(source.tokens.some(entry => entry.id === "s2"), "second stack should remain after first removal");
  assert(source.tokens.some(entry => entry.id === "s3"), "third stack should remain after first removal");

  source.removeStack(s3);
  const expectedAfterSecondRemoval = initialEntries
    .filter(entry => entry.stackId === source.inspect().stackIds[0] && entry.entryId !== drawn._entryId)
    .map(entry => entry.entryId)
    .sort();
  assert(source.tokens.map(entry => entry._entryId!).sort().join(",") === expectedAfterSecondRemoval.join(","),
    "earlier stack deletion must not shift the selected stack identity");
  assert(source.tokens.every(entry => entry.id !== "s3"),
    "removing a later stack after an earlier deletion must target that stack");
  assert(source.tokens.every(entry => entry._sourceStackId !== s1SourceId),
    "duplicate nominal token IDs must not identify another stack's entries");
});

function assertExactEntryIds(actual: readonly { _entryId?: string }[], expected: readonly string[], message: string): void {
  const ids = actual.map(entry => entry._entryId ?? "missing-entry-id");
  assert(ids.join(",") === expected.join(","), `${message}: ${ids.join(",")} !== ${expected.join(",")}`);
  assert(new Set(ids).size === ids.length, `${message}: logical membership contains duplicate entry IDs`);
}

function assertStackResetConsistency(stack: Stack): void {
  const state = stack.session.state.stack!;
  const keyed = state.resetEntries ?? {};
  const logicalIds = stack.tokens.map(entry => entry._entryId!);
  assert(new Set(logicalIds).size === logicalIds.length, "Stack logical union must not duplicate entries");
  for (const entryId of Object.keys(keyed)) {
    assert(keyed[entryId]._entryId === entryId, "Stack keyed entry ID must match its map key");
    assert(typeof state.stackRanks?.[entryId] === "number", "Stack keyed entry must have a rank");
  }
  for (const entry of stack.tokens) {
    assert(typeof state.stackRanks?.[entry._entryId!] === "number", "Stack logical entry must have a rank");
  }
}

function assertSourceResetConsistency(source: Source): void {
  const state = source.session.state.source!;
  const active = new Set(state.stackIds);
  const logicalIds = source.tokens.map(entry => entry._entryId!);
  assert(new Set(logicalIds).size === logicalIds.length, "Source logical union must not duplicate entries");
  for (const stackId of state.stackIds) {
    const template = state.resetTemplates?.[stackId];
    assert(Array.isArray(template), "Every active Source stack must retain its reset template");
    const child = state.resetEntries?.[stackId] ?? {};
    for (const entryId of Object.keys(child)) {
      assert(child[entryId]._entryId === entryId, "Source keyed entry ID must match its map key");
      assert(child[entryId]._sourceStackId === stackId, "Source keyed entry must retain its stack binding");
      assert(typeof state.tokenRanks?.[entryId] === "number", "Source keyed entry must have a rank");
    }
  }
  for (const entry of source.tokens) {
    assert(typeof entry._sourceStackId === "string" && active.has(entry._sourceStackId),
      "Source logical union must ignore inactive stack IDs");
    assert(typeof state.tokenRanks?.[entry._entryId!] === "number", "Source logical entry must have a rank");
  }
}

test("Stack reset and concurrent insert merge as a keyed/list union", () => {
  const base = new Chronicle();
  makeStack(base, ["a", "b", "c"]);
  const left = base.fork();
  const right = base.fork();
  const resetStack = Stack.fromDocument(left);
  const insertedStack = Stack.fromDocument(right);
  resetStack.reset();
  const expectedResetIds = resetStack.tokens.map(entry => entry._entryId!);
  insertedStack.insertAt(token("inserted"), insertedStack.size);
  const insertedId = insertedStack.tokens.find(entry => entry.id === "inserted")!._entryId!;

  mergeBoth(left, right);
  const leftStack = Stack.fromDocument(left);
  const rightStack = Stack.fromDocument(right);
  const expected = [...expectedResetIds, insertedId];
  assertExactEntryIds(leftStack.tokens, expected, "Stack reset+insert merge order");
  assertExactEntryIds(rightStack.tokens, expected, "Stack reverse reset+insert merge order");
  assertStackResetConsistency(leftStack);
  assertStackResetConsistency(rightStack);

  leftStack.draw();
  leftStack.reset();
  assertStackResetConsistency(leftStack);
  leftStack.removeAt(0);
  assert(leftStack.tokens.length === 2, "Stack should support draw, reset, and keyed remove after merge");
});

test("Source reset and concurrent removeStackById keep the removed stack unreachable", () => {
  const base = new Chronicle();
  const first = makeStack(new Chronicle(), ["first-a", "first-b"]);
  const second = makeStack(new Chronicle(), ["second-a", "second-b"]);
  const baseSource = new Source(base, [first, second]);
  const stackIds = baseSource.inspect().stackIds;
  const left = base.fork();
  const right = base.fork();
  const resetSource = Source.fromDocument(left);
  const removedSource = Source.fromDocument(right);
  resetSource.reset();
  const expected = resetSource.tokens
    .filter(entry => entry._sourceStackId === stackIds[1])
    .map(entry => entry._entryId!);
  removedSource.removeStackById(stackIds[0]);

  mergeBoth(left, right);
  const leftSource = Source.fromDocument(left);
  const rightSource = Source.fromDocument(right);
  assertExactEntryIds(leftSource.tokens, expected, "Source reset+remove merge order");
  assertExactEntryIds(rightSource.tokens, expected, "Source reverse reset+remove merge order");
  assertSourceResetConsistency(leftSource);
  assertSourceResetConsistency(rightSource);
  assert(leftSource.tokens.every(entry => entry._sourceStackId !== stackIds[0]),
    "A concurrently reset removed Source stack must remain unreachable");

  leftSource.draw();
  leftSource.reset();
  leftSource.removeStackById(stackIds[1]);
  assert(leftSource.tokens.length === 0 && leftSource.inspect().stacks === 0,
    "Source should support draw, reset, and remove after reset+remove merge");
});

test("Source reset and concurrent addStack preserve both active stack templates", () => {
  const base = new Chronicle();
  const original = makeStack(new Chronicle(), ["original-a", "original-b"]);
  const baseSource = new Source(base, [original]);
  const originalId = baseSource.inspect().stackIds[0];
  const left = base.fork();
  const right = base.fork();
  const resetSource = Source.fromDocument(left);
  const addedSource = Source.fromDocument(right);
  resetSource.reset();
  const addedStack = makeStack(new Chronicle(), ["added-a", "added-b"]);
  addedSource.addStack(addedStack);
  const addedId = addedSource.inspect().stackIds[1];
  const expected = [
    ...resetSource.tokens.filter(entry => entry._sourceStackId === originalId).map(entry => entry._entryId!),
    ...addedSource.tokens.filter(entry => entry._sourceStackId === addedId).map(entry => entry._entryId!),
  ];

  mergeBoth(left, right);
  const leftSource = Source.fromDocument(left);
  const rightSource = Source.fromDocument(right);
  assertExactEntryIds(leftSource.tokens, expected, "Source reset+add merge order");
  assertExactEntryIds(rightSource.tokens, expected, "Source reverse reset+add merge order");
  assertSourceResetConsistency(leftSource);
  assertSourceResetConsistency(rightSource);

  leftSource.draw();
  leftSource.reset();
  leftSource.removeStackById(addedId);
  assert(leftSource.tokens.every(entry => entry._sourceStackId === originalId),
    "Removing the concurrently added stack must preserve the reset stack");
  assert(leftSource.inspect().stacks === 1, "Source should retain one active stack after follow-up removal");
});

test("Concurrent identical Stack and Source resets converge to one keyed membership", () => {
  const stackBase = new Chronicle();
  makeStack(stackBase, ["a", "b", "c"]);
  const stackLeft = Stack.fromDocument(stackBase.fork());
  const stackRight = Stack.fromDocument(stackBase.fork());
  stackLeft.reset();
  stackRight.reset();
  const expectedStack = stackLeft.tokens.map(entry => entry._entryId!);
  mergeBoth(stackLeft.session, stackRight.session);
  assertExactEntryIds(Stack.fromDocument(stackLeft.session).tokens, expectedStack, "Stack reset+reset merge order");
  assertExactEntryIds(Stack.fromDocument(stackRight.session).tokens, expectedStack, "Stack reverse reset+reset merge order");

  const sourceBase = new Chronicle();
  const sourceStack = makeStack(new Chronicle(), ["x", "y"]);
  new Source(sourceBase, [sourceStack]);
  const sourceLeft = Source.fromDocument(sourceBase.fork());
  const sourceRight = Source.fromDocument(sourceBase.fork());
  sourceLeft.reset();
  sourceRight.reset();
  const expectedSource = sourceLeft.tokens.map(entry => entry._entryId!);
  mergeBoth(sourceLeft.session, sourceRight.session);
  assertExactEntryIds(Source.fromDocument(sourceLeft.session).tokens, expectedSource, "Source reset+reset merge order");
  assertExactEntryIds(Source.fromDocument(sourceRight.session).tokens, expectedSource, "Source reverse reset+reset merge order");
  assertSourceResetConsistency(Source.fromDocument(sourceLeft.session));
  Source.fromDocument(sourceLeft.session).draw();
  Source.fromDocument(sourceLeft.session).reset();
});

test("Space shuffle converges with concurrent flip, remove, and place", () => {
  const base = new Chronicle();
  const space = new Space(base);
  space.createZone("table");
  const p1 = space.place("table", token("p1"))!;
  const p2 = space.place("table", token("p2"))!;
  space.place("table", token("p3"));

  const a = base.fork();
  const b = base.fork();
  const spaceA = new Space(a);
  const spaceB = new Space(b);
  spaceA.shuffleZone("table", 53);
  spaceB.flip("table", p1.id, false);
  spaceB.remove("table", p2.id);
  spaceB.place("table", token("p4"));
  mergeBoth(a, b);

  assertConverged(spaceA.zone("table"), spaceB.zone("table"), "space peers should converge");
  assert(spaceA.zone("table").length === 3, "remove and place should both survive shuffle");
  assert(spaceA.zone("table").map(item => item.tokenId).sort().join(",") === "p1,p3,p4",
    "space merge should preserve exact placement membership");
  assert(!spaceA.zone("table").some(item => item.id === p2.id), "removed placement should stay removed");
  assert(spaceA.zone("table").some(item => item.tokenId === "p4"), "placed item should survive shuffle");
  assert(spaceA.findCard(p1.id)?.faceUp === false, "concurrent flip should survive shuffle");

  const c = new Space(base.fork());
  const d = new Space(base.fork());
  c.shuffleZone("table", 71);
  d.shuffleZone("table", 71);
  assert(ids(c.zone("table")).join(",") === ids(d.zone("table")).join(","),
    "seeded Space shuffle should be deterministic across peers");
});

test("migrated containers converge in both merge directions", () => {
  const base = migratedLegacyEngine();
  const a = base.session.fork() as Chronicle;
  const b = base.session.fork() as Chronicle;
  const stackA = new Stack(a, [], { autoInit: false });
  const stackB = new Stack(b, [], { autoInit: false });
  const sourceA = new Source(a, [], { autoInit: false });
  const sourceB = new Source(b, [], { autoInit: false });
  const spaceA = new Space(a);
  const spaceB = new Space(b);

  stackA.shuffle(101);
  const stackDrawn = stackB.draw() as IToken;
  sourceA.shuffle(103);
  const sourceDrawn = sourceB.draw() as IToken;
  spaceA.shuffleZone("table", 107);
  spaceB.place("table", token("new-placement"));

  mergeBoth(a, b);
  assert(entryIds(stackA.tokens).join(",") === entryIds(stackB.tokens).join(","),
    "migrated Stack logical identities should converge in order");
  assert(!entryIds(stackA.tokens).includes(stackDrawn._entryId!), "migrated Stack draw should stay absent");
  assert(entryIds(sourceA.tokens).join(",") === entryIds(sourceB.tokens).join(","),
    "migrated Source logical identities should converge in order");
  assert(!entryIds(sourceA.tokens).includes(sourceDrawn._entryId!), "migrated Source draw should stay absent");
  assert(spaceA.zone("table").map(item => item.id).join(",") === spaceB.zone("table").map(item => item.id).join(","),
    "migrated Space logical identities should converge in order");
});

test("legacy Source duplicate-token mapping is deterministic", () => {
  const first = migratedLegacyEngine();
  const second = migratedLegacyEngine();
  const firstEntries = first.source!.tokens.map(entry => `${entry._entryId}:${entry._sourceStackId}`).join(",");
  const secondEntries = second.source!.tokens.map(entry => `${entry._entryId}:${entry._sourceStackId}`).join(",");
  assert(firstEntries === secondEntries, "duplicate-token Source migration should be deterministic");
  assert(first.session.state.source!.stackIds.join(",") === "legacy-left,legacy-right",
    "migration should preserve persisted Source stack IDs");
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

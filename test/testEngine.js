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
import { Engine } from "../engine/Engine.js";
import { Action } from "../engine/Action.js";
import { Chronicle } from "../core/Chronicle.js";
import { Stack } from "../core/Stack.js";
import { Source } from "../core/Source.js";
import { Space } from "../core/Space.js";
import { MemoryAdapter } from "../core/storage/MemoryAdapter.js";

let passed = 0;
let failed = 0;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function assertThrows(fn, message) {
  let threw = false;
  try { fn(); } catch { threw = true; }
  assert(threw, message);
}

function stableJson(value) {
  if (Array.isArray(value)) return value.map(stableJson);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stableJson(value[key])]));
  }
  return value;
}

function legacyToken(id) {
  return { id, label: id, group: null, text: id, meta: {}, char: "", kind: "card", index: 0 };
}

function legacyEngine({ sourceTokens, sourceBurned = [], includeZones = true } = {}) {
  const s1 = new Stack(new Chronicle(), [legacyToken("duplicate"), legacyToken("s1")]);
  const s2 = new Stack(new Chronicle(), [legacyToken("duplicate"), legacyToken("s2")]);
  const state = {
    stack: { stack: [legacyToken("a"), legacyToken("b")], drawn: [], discards: [] },
    source: {
      stackIds: ["s1-id", "s2-id"],
      tokens: sourceTokens ?? [legacyToken("duplicate"), legacyToken("s1"), legacyToken("duplicate"), legacyToken("s2")],
      burned: sourceBurned, seed: null, reshufflePolicy: { threshold: null, mode: "auto" },
    },
  };
  if (includeZones) {
    state.zones = {
      table: [{ id: "placement", tokenId: "a", tokenSnapshot: legacyToken("a"), x: 0, y: 0,
        faceUp: true, label: null, ts: 1, reversed: false, tags: [] }],
    };
  }
  const session = new Chronicle(state);
  const space = new Space(session);
  const stack = new Stack(session, [], { autoInit: false });
  const source = new Source(session, [], { autoInit: false });
  const engine = new Engine({ session, space, stack, source });
  return { engine, session, s1, s2 };
}

async function runTest(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ✗ ${name}`);
    console.error(`    ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function runTests() {
  console.log("⚙️ Engine Tests\n");

  await runTest("Only dispatch can invoke the Engine execution hook", async () => {
    const engine = new Engine();
    const action = new Action("game:setState", { key: "mark", value: true });
    assertThrows(() => engine.apply(action), "direct apply must reject before executing a handler");
    assert(engine.session.state.mark === undefined && !engine.history.length, "direct apply wrote state");
    await engine.dispatch(action.type, action.payload);
    assert(engine.session.state.mark && engine.history.length === 1, "dispatch lost its lifecycle");
    assertThrows(() => engine.apply(engine.history[0]), "a committed action cannot be applied again");
  });

  await runTest("Engine infers the canonical session from each supplied component", () => {
    const stackSession = new Chronicle();
    const stack = new Stack(stackSession, [legacyToken("stack")]);
    const stackEngine = new Engine({ stack });
    assert(stackEngine.session === stackSession, "Stack session should be adopted");
    assert(stackEngine.space.session === stackSession, "Missing Space should use the Stack session");

    const spaceSession = new Chronicle();
    const space = new Space(spaceSession, "board");
    const spaceEngine = new Engine({ space });
    assert(spaceEngine.session === spaceSession, "Space session should be adopted");

    const sourceSession = new Chronicle();
    const sourceStack = new Stack(new Chronicle(), [legacyToken("source")]);
    const source = new Source(sourceSession, [sourceStack]);
    const sourceEngine = new Engine({ source });
    assert(sourceEngine.session === sourceSession, "Source session should be adopted");
    assert(sourceEngine.space.session === sourceSession, "Missing Space should use the Source session");
  });

  await runTest("Engine accepts multiple components only when they share one exact session", () => {
    const session = new Chronicle();
    const stack = new Stack(session, [legacyToken("shared")]);
    const space = new Space(session, "shared-board");
    const source = new Source(session, [stack]);
    const engine = new Engine({ session, stack, space, source });
    assert(engine.session === session, "Explicit session should remain canonical");
    assert(engine.stack.session === session && engine.space.session === session && engine.source.session === session,
      "Every supplied component should retain the canonical session");
    assert(!engine.session.state.gameLoop, "Constructing the Engine should not create a loop");
  });

  await runTest("Engine rejects mismatched components before mutating either document", () => {
    const stackSession = new Chronicle();
    const spaceSession = new Chronicle();
    const stack = new Stack(stackSession, [legacyToken("stack")]);
    const space = new Space(spaceSession, "board");
    const stackBefore = stackSession.saveToBase64();
    const spaceBefore = spaceSession.saveToBase64();
    assertThrows(() => new Engine({ stack, space }), "Mismatched inferred sessions should reject");
    assert(stackSession.saveToBase64() === stackBefore, "Rejected inference must not mutate Stack session");
    assert(spaceSession.saveToBase64() === spaceBefore, "Rejected inference must not mutate Space session");
  });

  await runTest("Explicit Engine session rejects a mismatched component before mutation", () => {
    const explicit = new Chronicle();
    const componentSession = new Chronicle();
    const stack = new Stack(componentSession, [legacyToken("stack")]);
    const explicitBefore = explicit.saveToBase64();
    const componentBefore = componentSession.saveToBase64();
    assertThrows(() => new Engine({ session: explicit, stack }), "Explicit session mismatch should reject");
    assert(explicit.saveToBase64() === explicitBefore, "Explicit mismatch must not mutate canonical session");
    assert(componentSession.saveToBase64() === componentBefore, "Explicit mismatch must not mutate component session");
  });

  await runTest("Canonical session keeps dispatch, history, snapshot, and persistence coherent", async () => {
    const session = new Chronicle();
    const engine = new Engine({ session });
    await engine.dispatch("space:createZone", { name: "coherent" });
    assert(engine.session === session, "Engine should retain explicit session after dispatch");
    assert(engine.history.length === 1, "Dispatch should record history on the canonical Engine");
    const snapshot = engine.snapshot();
    assert(snapshot.crdt === session.saveToBase64(), "Snapshot should serialize the canonical session");

    const adapter = new MemoryAdapter();
    engine.useStorage(adapter);
    await engine.persist("canonical-session");
    const restoredSession = new Chronicle();
    const restored = new Engine({ session: restoredSession });
    restored.useStorage(adapter);
    assert(await restored.resume("canonical-session"), "Persistence should restore the saved state");
    assert(restored.session === restoredSession, "Resume should retain the Engine's canonical session object");
    assert(restored.space.zones.includes("coherent"), "Restored facade should read the canonical state");
  });

  await runTest("NetworkManager receives the adopted canonical session", () => {
    const session = new Chronicle();
    const engine = new Engine({ session });
    let adoptedSession;
    engine.net.connect = (_url, receivedSession) => { adoptedSession = receivedSession; };
    engine.connect("ws://unused");
    assert(adoptedSession === session, "NetworkManager should receive Engine.session");
  });

  await runTest("Canonical session has one state-updated relay", async () => {
    const session = new Chronicle();
    const engine = new Engine({ session });
    let updates = 0;
    engine.on("state:updated", () => { updates++; });
    await engine.dispatch("space:createZone", { name: "one-relay" });
    assert(updates === 1, `Expected one state-updated relay, got ${updates}`);
  });

  await runTest("GameLoop queues notifications during listener dispatch", async () => {
    const engine = new Engine();
    const loop = await engine.enableGameLoop(12);
    assert(loop.maxTurns === 12 && loop.engine === engine, "Opt-in loop should use the canonical Engine");
    const events = [];
    let nestedDispatch;
    loop.on("loop:start", () => {
      events.push("start");
      nestedDispatch = engine.dispatch("game:nextTurn", { agentCount: 1 });
    });
    loop.on("turn:changed", event => {
      events.push(`turn:${event.payload.payload.turn}`);
    });

    await engine.dispatch("game:loopStart", {});
    if (nestedDispatch) await nestedDispatch;

    assert(events.join(",") === "start,turn:1",
      `Expected queued notifications to preserve current state order, got ${events.join(",")}`);
    assert(loop.turn === 1, `Nested listener dispatch should advance to turn 1, got ${loop.turn}`);
    assert(await engine.enableGameLoop() === loop, "Repeated attachment must preserve the loop");
    const branch = engine.fork();
    const before = branch.session.state;
    assert((await branch.enableGameLoop()).turn === 1 && branch.session.state === before, "Branch reset its loop");
  });

  await runTest("token:merge always generates a fresh result id", async () => {
    const engine = new Engine();
    const tokens = [legacyToken("first"), legacyToken("second")];
    const first = await engine.dispatch("token:merge", {
      tokens,
      properties: { id: "property-id" },
    });
    const second = await engine.dispatch("token:merge", {
      tokens,
      properties: { id: first.merged.id },
    });

    assert(first.merged.id !== "first" && first.merged.id !== "second",
      "Merged id should not reuse an input id");
    assert(first.merged.id !== "property-id", "Merged id should not reuse a property id");
    assert(second.merged.id !== first.merged.id, "Each merge should generate a fresh id");

    const originalNow = Date.now;
    const originalRandom = Math.random;
    try {
      Date.now = () => 123;
      Math.random = () => 0;
      const collisionBase = "merged-123-";
      const collision = await engine.dispatch("token:merge", {
        tokens: [legacyToken(collisionBase), legacyToken(`${collisionBase}-1`)],
        properties: { id: `${collisionBase}-2` },
      });
      assert(collision.merged.id === `${collisionBase}-3`,
        `Deterministic collision avoidance should choose the next free id, got ${collision.merged.id}`);
    } finally {
      Date.now = originalNow;
      Math.random = originalRandom;
    }
  });

  await runTest("Engine compacts locally and clears history", () => {
    const engine = new Engine();
    engine.dispatch("space:createZone", { name: "local-compaction" });
    const stateBefore = JSON.stringify(stableJson(engine.session.state));

    engine.compact();

    assert(engine.history.length === 0, "local compaction should clear action history");
    assert(JSON.stringify(stableJson(engine.session.state)) === stateBefore, "compaction should preserve current state");
  });

  await runTest("Engine rejects compaction while network or sync is attached", () => {
    const engine = new Engine();
    engine.dispatch("space:createZone", { name: "attached-compaction" });
    const stateBefore = engine.session.saveToBase64();
    const historyBefore = engine.history.length;

    // Attach lightweight stand-ins so this test does not need a live relay.
    engine.net._network = { disconnect() {} };
    let rejected = false;
    try {
      engine.compact();
    } catch (err) {
      rejected = err instanceof Error && /disconnect/i.test(err.message);
    }

    assert(rejected, "compaction should reject while a network is attached");
    assert(engine.session.saveToBase64() === stateBefore, "rejected compaction must not mutate the document");
    assert(engine.history.length === historyBefore, "rejected compaction must not clear history");

    engine.net._network = undefined;
    engine.net._sync = {};
    rejected = false;
    try {
      engine.compact();
    } catch {
      rejected = true;
    }
    assert(rejected, "compaction should reject while sync is attached");

    // Public disconnect removes both attachments and makes compaction available.
    engine.disconnect();
    engine.compact();
    assert(engine.history.length === 0, "compaction should work after explicit disconnect");
  });

  await runTest("legacy container migration is atomic, guarded, and rebinds Source stacks", () => {
    const { engine, session, s1, s2 } = legacyEngine();
    const beforeOperation = session.saveToBase64();
    let rejected = false;
    try { engine.stack.shuffle(12); } catch (err) { rejected = /migrateLegacyContainers/i.test(err.message); }
    assert(rejected, "unmigrated ordered operations should require explicit migration");
    rejected = false;
    try { engine.source.draw(); } catch (err) { rejected = /migrateLegacyContainers/i.test(err.message); }
    assert(rejected, "unmigrated Source operations should require explicit migration");
    rejected = false;
    try { engine.space.shuffleZone("table", 12); } catch (err) { rejected = /migrateLegacyContainers/i.test(err.message); }
    assert(rejected, "unmigrated Space operations should require explicit migration");
    assert(session.saveToBase64() === beforeOperation, "rejected legacy operation must not mutate state");

    engine.net._network = { disconnect() {} };
    const beforeNetworkReject = session.saveToBase64();
    rejected = false;
    try { engine.migrateLegacyContainers({ sourceBindings: [{ stackId: "s1-id", stack: s1 }, { stackId: "s2-id", stack: s2 }] }); }
    catch (err) { rejected = /disconnect/i.test(err.message); }
    assert(rejected, "migration should reject while network is attached");
    assert(session.saveToBase64() === beforeNetworkReject, "network rejection must preserve serialized state");
    engine.net._network = undefined;

    engine.net._sync = {};
    const beforeSyncReject = session.saveToBase64();
    rejected = false;
    try { engine.migrateLegacyContainers({ sourceBindings: [{ stackId: "s1-id", stack: s1 }, { stackId: "s2-id", stack: s2 }] }); }
    catch (err) { rejected = /disconnect/i.test(err.message); }
    assert(rejected, "migration should reject while sync is attached");
    assert(session.saveToBase64() === beforeSyncReject, "sync rejection must preserve serialized state");
    engine.net._sync = undefined;

    engine.migrateLegacyContainers({ sourceBindings: [{ stackId: "s1-id", stack: s1 }, { stackId: "s2-id", stack: s2 }] });
    assert(session.state.stack.orderingVersion === 1, "Stack should be marked migrated");
    assert(session.state.source.orderingVersion === 1, "Source should be marked migrated");
    assert(session.state.zoneOrderingVersion === 1, "Space should be marked migrated");
    assert(engine.stack.tokens.map(card => card._entryId).join(",") ===
      ["a", "b"].map((_, i) => session.state.stack.stack[i]._entryId).join(","),
      "Stack migration should preserve physical logical order");
    const drawn = engine.source.draw();
    assert(!engine.source.tokens.some(entry => entry._entryId === drawn._entryId),
      "drawn Source entry must be absent by stable identity");
    engine.source.removeStack(s1);
    assert(engine.source.tokens.every(entry => entry._sourceStackId !== "s1-id"),
      "post-migration Source removal should use the rebound stable binding");

    const incomplete = legacyEngine();
    const beforeIncomplete = incomplete.session.saveToBase64();
    rejected = false;
    try { incomplete.engine.migrateLegacyContainers({ sourceBindings: [{ stackId: "s1-id", stack: incomplete.s1 }] }); }
    catch { rejected = true; }
    assert(rejected, "incomplete Source bindings should reject");
    assert(incomplete.session.saveToBase64() === beforeIncomplete,
      "incomplete migration must not mutate CRDT or facades");

    const drawnFixture = legacyEngine({
      sourceTokens: [legacyToken("duplicate"), legacyToken("duplicate"), legacyToken("s2")],
      sourceBurned: [legacyToken("s1")],
    });
    drawnFixture.engine.migrateLegacyContainers({ sourceBindings: [
      { stackId: "s1-id", stack: drawnFixture.s1 }, { stackId: "s2-id", stack: drawnFixture.s2 },
    ] });
    const activeS1 = drawnFixture.engine.source.tokens.find(entry => entry._sourceStackId === "s1-id");
    assert(activeS1, "legacy Source should map active entries even when a candidate was burned");
    drawnFixture.engine.source.removeStack(drawnFixture.s1);
    assert(drawnFixture.engine.source.tokens.every(entry => entry._sourceStackId !== "s1-id"),
      "Source removal should remain exact after unused drawn/burned candidates");
    assert(drawnFixture.engine.source.tokens.length === 2 &&
      drawnFixture.engine.source.tokens.every(entry => entry._sourceStackId === "s2-id"),
      "unused legacy candidates must not become active Source entries");

    const unmatched = legacyEngine({
      sourceTokens: [legacyToken("duplicate"), legacyToken("s1"), legacyToken("unmatched")],
    });
    const beforeUnmatched = unmatched.session.saveToBase64();
    rejected = false;
    try { unmatched.engine.migrateLegacyContainers({ sourceBindings: [
      { stackId: "s1-id", stack: unmatched.s1 }, { stackId: "s2-id", stack: unmatched.s2 },
    ] }); } catch { rejected = true; }
    assert(rejected, "unmatched active Source data should reject migration");
    assert(unmatched.session.saveToBase64() === beforeUnmatched,
      "unmatched Source rejection must remain atomic");

    const noZones = legacyEngine({ includeZones: false });
    noZones.engine.migrateLegacyContainers({ sourceBindings: [
      { stackId: "s1-id", stack: noZones.s1 }, { stackId: "s2-id", stack: noZones.s2 },
    ] });
    assert(noZones.session.state.zoneOrderingVersion === 1, "no-zones migration should initialize Space version");
    assert(noZones.session.state.zones && Object.keys(noZones.session.state.zones).length === 0,
      "no-zones migration should create empty Space state");
    noZones.engine.space.createZone("after-migration");
    assert(noZones.engine.space.zone("after-migration").length === 0,
      "migrated no-zones Space should allow ordered access");

    const corrupt = new Engine();
    corrupt.stack = new Stack(corrupt.session, [legacyToken("corrupt")]);
    corrupt.session.change("make ordering metadata incomplete", doc => { delete doc.stack.stackRanks; });
    const beforeCorrupt = corrupt.session.saveToBase64();
    rejected = false;
    try { corrupt.stack.shuffle(1); } catch (err) { rejected = /corrupt|incomplete/i.test(err.message); }
    assert(rejected, "incomplete version-1 metadata should fail closed");
    assert(corrupt.session.saveToBase64() === beforeCorrupt,
      "corruption rejection must not mutate serialized state");
  });

  await runTest("space:lockZone persists into CRDT doc", () => {
    const engine = new Engine();
    engine.dispatch("space:createZone", { name: "table" });
    engine.dispatch("space:lockZone", { zone: "table", locked: true });

    // Lock is read from the doc, not an in-memory set.
    assert(engine.space._isLocked("table") === true, "zone should be locked");
    // The lock is stored under a _lock:<zone> key in the zones map.
    assert(engine.session.state.zones["_lock:table"] === true, `_lock:table should be true, got ${engine.session.state.zones["_lock:table"]}`);
    // The lock key must not surface as a real zone.
    assert(!engine.space.zones.includes("_lock:table"), "_lock:table must not appear in zones()");
    assert(engine.space.zones.includes("table"), "table should appear in zones()");

    // Unlock writes false, does not delete the key.
    engine.dispatch("space:lockZone", { zone: "table", locked: false });
    assert(engine.space._isLocked("table") === false, "zone should be unlocked");
    assert(engine.session.state.zones["_lock:table"] === false, `_lock:table should be false after unlock, got ${engine.session.state.zones["_lock:table"]}`);
  });

  await runTest("space:lockZone survives persist/resume round-trip", async () => {
    const engine = new Engine();
    const adapter = new MemoryAdapter();
    engine.useStorage(adapter);

    engine.dispatch("space:createZone", { name: "table" });
    engine.dispatch("space:lockZone", { zone: "table", locked: true });
    assert(engine.space._isLocked("table") === true, "zone locked before persist");

    await engine.persist("lock-save", "lock persistence test");

    const engine2 = new Engine();
    engine2.useStorage(adapter);
    const loaded = await engine2.resume("lock-save");
    assert(loaded === true, "resume should return true");

    assert(engine2.space._isLocked("table") === true, "zone should still be locked after resume");
    const zones = engine2.session.state.zones;
    assert(zones["_lock:table"] === true, `_lock:table should be true after resume, got ${zones["_lock:table"]}`);
    assert(!engine2.space.zones.includes("_lock:table"), "_lock:table must not surface as a zone after resume");
  });

  await runTest("space:lockZone syncs between peers via merge", () => {
    const engineA = new Engine();
    const engineB = new Engine();

    engineA.dispatch("space:createZone", { name: "table" });
    engineA.dispatch("space:lockZone", { zone: "table", locked: true });

    engineB.session.merge(engineA.session);
    assert(engineB.space._isLocked("table") === true, "lock should sync to peer B via merge");
    assert(engineB.space.zones.includes("table"), "table zone should sync to peer B");
    assert(!engineB.space.zones.includes("_lock:table"), "_lock:table must not surface as a zone on peer B");
  });

  if (failed > 0) {
    console.error(`\n❌ ${failed} test(s) failed, ${passed} passed`);
    process.exit(1);
  }
  console.log(`\n✅ All ${passed} tests passed`);
}

runTests();

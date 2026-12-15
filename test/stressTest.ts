#!/usr/bin/env node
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

/**
 * Stress Test: CRDT Document Growth & HistoryManager Memory
 *
 * Verify card conservation and bounded checkpoint retention over 500
 * draw/place pairs. Sizes, heap use and timing are diagnostic only.
 *
 * Run: npm run test:stress
 */

import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { Chronicle } from "../core/Chronicle.js";
import { Engine } from "../engine/Engine.js";
import { Stack } from "../core/Stack.js";
import { Token } from "../core/Token.js";

// ── Helpers ──────────────────────────────────────────────────────────────────

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatMs(ms: number): string {
  if (ms < 1) return `${(ms * 1000).toFixed(0)} µs`;
  if (ms < 1000) return `${ms.toFixed(1)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

function heapMB(): number {
  return Math.round(process.memoryUsage().heapUsed / 1024 / 1024 * 10) / 10;
}

// ── Token factory ────────────────────────────────────────────────────────────

let tokenCounter = 0;
function makeToken(label?: string): Token {
  const id = `tok-${tokenCounter++}`;
  return new Token({
    id,
    group: "game",
    label: label ?? `Token ${tokenCounter}`,
    text: "",
    char: "●",
    kind: "marker",
    index: tokenCounter,
    meta: { color: "blue", strength: 1 },
  });
}

// ── Build a large deck ───────────────────────────────────────────────────────

function makeDeck(size: number): Token[] {
  const tokens: Token[] = [];
  for (let i = 0; i < size; i++) {
    tokens.push(makeToken(`card-${i}`));
  }
  return tokens;
}

// ── Measurement ──────────────────────────────────────────────────────────────

function measure(engine: Engine, actions: number, latency: number) {
  // Compare base64 sizes, not estimates of the entire JS object graph.
  const document = engine.session.saveToBase64().length;
  const checkpoints = engine.historyManager["_checkpoints"];
  ok(checkpoints.length <= 5, `Checkpoint cap exceeded after ${actions} actions`);
  const bytes = checkpoints.reduce((sum, cp) => sum + cp.snapshot.length, 0);
  console.log(
    `${String(actions).padEnd(8)} ${formatBytes(document).padEnd(12)} ${formatBytes(bytes).padEnd(12)} ` +
    `${formatMs(latency).padEnd(12)} ${heapMB()} MB`
  );
}

// ── Stress test ──────────────────────────────────────────────────────────────

const DECK_SIZE = 520;
const MEASURE_AT = [10, 50, 100, 200, 350, 500, 1000];

async function main() {
  console.log("📊 Stress Test: CRDT Document Growth & HistoryManager Memory\n");
  console.log(`Deck size: ${DECK_SIZE} tokens`);
  console.log(`Measuring at: ${MEASURE_AT.join(", ")} actions\n`);

  const deck = makeDeck(DECK_SIZE);
  const stack = new Stack(new Chronicle(), deck, { seed: 42 });
  const engine = new Engine({ stack });
  try {
    await engine.dispatch("space:createZone", { name: "zone-a" });
    await engine.dispatch("space:createZone", { name: "zone-b" });
    const setup = engine.history.length;
    console.log("Actions  Doc Size     Checkpoints  Avg Dispatch Heap");
    measure(engine, 0, 0);

    let actions = 0;
    for (const target of MEASURE_AT) {
      const previous = actions;
      const start = performance.now();
      while (actions < target) {
        const i = actions / 2;
        const zone = i % 2 === 0 ? "zone-a" : "zone-b";
        const [card] = await engine.dispatch("stack:draw", { count: 1 });
        ok(card, `Empty draw at pair ${i}`);
        await engine.dispatch("space:place", { zone, card, opts: { x: i % 20, y: Math.floor(i / 20) } });
        actions += 2;
      }
      const elapsed = performance.now() - start;
      strictEqual(engine.history.length - setup, target, "Missing or extra dispatches");
      measure(engine, actions, elapsed / (actions - previous));
    }

    strictEqual(engine.historyManager["_checkpoints"].length, 5, "Expected five retained checkpoints");
    strictEqual(engine.space.zoneCount("zone-a"), 250);
    strictEqual(engine.space.zoneCount("zone-b"), 250);
    const ids = [...stack.tokens.map(t => t.id), ...engine.space.cards().map(p => p.tokenId)];
    deepStrictEqual(ids.sort(), deck.map(t => t.id).sort(), "Lost or duplicated cards");
    console.log(`✓ ${actions} actions, ${ids.length} cards accounted for, five checkpoints retained`);
  } finally {
    await engine.shutdown();
  }
}

main().catch((err) => {
  console.error("Stress test failed:", err);
  process.exit(1);
});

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
/*
 * Regression test for C6: component-level emit() failures must not corrupt
 * the dispatch outcome or drop the action from history.
 *
 * Stack/Source/Space handlers emit events AFTER the CRDT change but INSIDE
 * the dispatch call. If a listener throws, that exception used to propagate
 * out of the session.change call chain, get wrapped in a DispatchError, and
 * cause _recordSuccessfulAction to be skipped — the document mutated but the
 * action was absent from history and the caller saw failure.
 *
 * Emitter.emit now isolates per-listener failures (surfaced via an "error"
 * event), so a throwing listener must not fail the dispatch or drop the action.
 */
import { Engine } from "../engine/Engine.js";
import { Stack } from "../core/Stack.js";
import { Token } from "../core/Token.js";
import { Emitter } from "../core/events.js";

let passed = 0;
let failed = 0;

// Listener errors are surfaced via the emitter's "error" event (not re-thrown
// asynchronously, which would crash the process). We count them here and assert
// they surfaced without corrupting the synchronous dispatch.
let listenerErrors = 0;

async function test(name: string, fn: () => void | Promise<void>): Promise<void> {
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

function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}

function makeEngine(): Engine {
  const engine = new Engine();
  engine.stack = new Stack(engine.session as any, [
    new Token({ id: "a", label: "A" }),
    new Token({ id: "b", label: "B" }),
    new Token({ id: "c", label: "C" }),
  ]);
  // Listener errors surface via the emitter's "error" event; count them here.
  // The throwing listeners are registered on the Stack, so the "error" event
  // fires on the Stack emitter.
  engine.stack.on("error", () => {
    listenerErrors++;
  });
  return engine;
}

async function runTests() {
  console.log("🔌 Emit Isolation Tests\n");

  await test("error listeners cannot recursively re-emit error events", () => {
    const emitter = new Emitter();
    let errorEvents = 0;
    emitter.on("error", () => {
      errorEvents++;
      emitter.emit("error", { payload: { error: new Error("nested") } });
      throw new Error("error listener exploded");
    });
    emitter.on("boom", () => { throw new Error("boom"); });

    emitter.emit("boom");
    assert(errorEvents === 1, `error should be reported once, got ${errorEvents}`);
  });

  await test("throwing stack:draw listener does not fail the dispatch", async () => {
    const engine = makeEngine();
    // A listener that throws on the component-level "draw" event.
    engine.stack!.on("draw", () => {
      throw new Error("listener exploded");
    });

    const outcome = await engine.dispatchChecked("stack:draw");
    assert(outcome.ok === true, `dispatch should succeed, got ${JSON.stringify(outcome)}`);
  });

  await test("throwing stack:draw listener still records the action in history", async () => {
    const engine = makeEngine();
    engine.stack!.on("draw", () => {
      throw new Error("listener exploded");
    });

    const before = engine.history.length;
    const outcome = await engine.dispatchChecked("stack:draw");
    assert(outcome.ok === true, `dispatch should succeed, got ${JSON.stringify(outcome)}`);
    assert(
      engine.history.length === before + 1,
      `action should be recorded in history (${before} -> ${engine.history.length})`
    );
    const last = engine.history[engine.history.length - 1];
    assert(last.type === "stack:draw", `last history action should be stack:draw, got ${last.type}`);
  });

  await test("throwing listener does not prevent subsequent listeners from running", () => {
    const engine = makeEngine();
    let secondRan = false;
    engine.stack!.on("draw", () => {
      throw new Error("listener exploded");
    });
    engine.stack!.on("draw", () => {
      secondRan = true;
    });

    engine.stack!.draw();
    assert(secondRan, "second listener should still run after the first throws");
  });

  await test("rejected async listeners are isolated and reported", async () => {
    const emitter = new Emitter();
    let errors = 0;
    let secondRan = false;
    let resolveError!: () => void;
    const errorReported = new Promise<void>((resolve) => {
      resolveError = resolve;
    });
    emitter.on("error", () => {
      errors++;
      resolveError();
    });
    emitter.on("async-work", async () => {
      throw new Error("async listener exploded");
    });
    emitter.on("async-work", () => { secondRan = true; });

    emitter.emit("async-work");
    assert(secondRan, "later listeners should run after an async rejection");
    await errorReported;
    assert(errors === 1, `async listener rejection should emit one error, got ${errors}`);
  });

  // Listener errors are surfaced via the emitter's "error" event. Assert they
  // surfaced without corrupting the synchronous dispatch.
  assert(listenerErrors >= 3, `listener errors should surface via the error event, got ${listenerErrors}`);

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}

runTests().catch((err) => {
  console.error(`✗ Emit isolation harness failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});

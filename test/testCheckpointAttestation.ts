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

import {
  CheckpointAttestationError,
  CheckpointAttesterNotConfiguredError,
  Engine,
  InvalidCheckpointAttestationRequestError,
} from "../engine/index.js";
import type {
  CheckpointAttestationErrorCode,
  CheckpointAttestationRequest,
  CheckpointAttestationResult,
  CheckpointAttester,
  CheckpointKind,
} from "../engine/index.js";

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

const digest = "a".repeat(64);
const kind: CheckpointKind = "checkpoint";
const request: CheckpointAttestationRequest & { sentinel: string } = {
  digest,
  kind,
  version: "v1",
  sentinel: "must-not-reach-provider",
};

function assertUnchanged(engine: Engine, stateBefore: string, historyBefore: number, operation: string): void {
  assert(engine.session.saveToBase64() === stateBefore, `${operation} must not mutate the Chronicle`);
  assert(engine.history.length === historyBefore, `${operation} must not change action history`);
}

async function seedEngine(engine: Engine): Promise<void> {
  await engine.dispatch("game:setState", {
    key: "attestationAudit",
    value: { before: true },
    replace: true,
  });
}

await test("root core entrypoint exports attestation types and errors", async () => {
  const error: CheckpointAttestationError = new CheckpointAttesterNotConfiguredError();
  const code: CheckpointAttestationErrorCode = error.code;
  assert(error instanceof CheckpointAttestationError, "attestation errors must use the exported base error");
  assert(code === "NOT_CONFIGURED", "exported attestation error code is incorrect");
  const result: CheckpointAttestationResult = { proofBundle: "opaque" };
  const attester: CheckpointAttester = { attest: async () => result };
  assert((await new Engine({ checkpointAttester: attester }).attestCheckpoint(request)).proofBundle === "opaque", "root exports must be usable");
});

console.log("\n🔏 Checkpoint attestation tests\n");

await test("rejects malformed digests before invoking the provider", async () => {
  let calls = 0;
  const attester: CheckpointAttester = { attest: async () => { calls++; return { proofBundle: "unused" }; } };
  const engine = new Engine({ checkpointAttester: attester });

  await assertRejects(engine.attestCheckpoint({ ...request, digest: digest.toUpperCase() }), InvalidCheckpointAttestationRequestError);
  await assertRejects(engine.attestCheckpoint({ ...request, digest: "not-a-digest" }), InvalidCheckpointAttestationRequestError);
  assert(calls === 0, "provider must not be called for malformed digests");
});

await test("returns opaque provider results and emits safe success metadata", async () => {
  const proofBundle = { opaque: true, secret: "not-for-events" };
  const attester: CheckpointAttester = { attest: async received => {
    assert(received !== request, "provider must not receive the caller request");
    assert(Object.isFrozen(received), "provider request must be immutable");
    assert(JSON.stringify(received) === JSON.stringify({ digest, kind, version: "v1" }), "provider request must be allowlisted");
    assert(Object.keys(received).length === 3 && !Object.hasOwn(received, "sentinel"), "provider request must contain exactly three fields");
    return { proofBundle };
  } };
  const engine = new Engine({ checkpointAttester: attester });
  await seedEngine(engine);
  const stateBefore = engine.session.saveToBase64();
  const historyBefore = engine.history.length;
  let event: any;
  engine.on("checkpoint:attested", received => { event = received; });

  const result = await engine.attestCheckpoint(request);
  assert(result.proofBundle === proofBundle, "provider result must be returned exactly");
  assertUnchanged(engine, stateBefore, historyBefore, "successful attestation");
  assert(event.payload.payload.digest === digest, "success event should include digest metadata");
  assert(event.payload.payload.kind === "checkpoint", "success event should include kind metadata");
  assert(event.payload.payload.version === "v1", "success event should include version metadata");
  assert(Object.keys(event.payload.payload).length === 3, "success event must contain only request metadata");
  assert(!("proofBundle" in event.payload.payload), "success event must not include proof bundle");
});

await test("provider failures preserve state/history and emit only safe metadata", async () => {
  const providerError = new Error("provider failure: secret proof material");
  const attester: CheckpointAttester = { attest: async received => {
    assert(received !== request, "provider must not receive the caller request on failure");
    throw providerError;
  } };
  const engine = new Engine({ checkpointAttester: attester });
  await seedEngine(engine);
  const stateBefore = engine.session.saveToBase64();
  const historyBefore = engine.history.length;
  let event: any;
  engine.on("checkpoint:attestationFailed", received => { event = received; });

  await assertRejects(engine.attestCheckpoint(request), Error);
  assertUnchanged(engine, stateBefore, historyBefore, "failed attestation");
  const eventPayload = event.payload.payload;
  assert(Object.keys(eventPayload).length === 3, "failure event must contain only request metadata");
  assert(eventPayload.digest === digest, "failure event should include digest metadata");
  assert(eventPayload.kind === kind, "failure event should include kind metadata");
  assert(eventPayload.version === "v1", "failure event should include version metadata");
  assert(!Object.hasOwn(eventPayload, "error"), "failure event must not include provider error data");
  assert(!JSON.stringify(eventPayload).includes("secret proof material"), "failure event must not expose provider error data");
});

await test("rejects clearly when no attester is configured without changing state or history", async () => {
  const engine = new Engine();
  await seedEngine(engine);
  const stateBefore = engine.session.saveToBase64();
  const historyBefore = engine.history.length;

  await assertRejects(engine.attestCheckpoint(request), CheckpointAttesterNotConfiguredError);
  assertUnchanged(engine, stateBefore, historyBefore, "unconfigured attestation");
});

async function assertRejects<T extends Error>(promise: Promise<unknown>, expected: new (...args: any[]) => T): Promise<void> {
  try {
    await promise;
  } catch (error) {
    assert(error instanceof expected, `expected ${expected.name}, got ${error instanceof Error ? error.name : String(error)}`);
    return;
  }
  throw new Error(`expected ${expected.name} rejection`);
}

console.log(`\n${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);

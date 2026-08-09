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
import { Source } from "../core/Source.js";
import { Space } from "../core/Space.js";
import { Stack } from "../core/Stack.js";
import { Token } from "../core/Token.js";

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

function ids(tokens: readonly { id: string }[]): string {
  return tokens.map(item => item.id).join(",");
}

function assertNoMembershipMetadata(value: unknown, message: string): void {
  const serialized = JSON.stringify(value);
  assert(!serialized.includes("_entryId") && !serialized.includes("_sourceStackId"), message);
}

function assertThrows(fn: () => void, message: string): void {
  let threw = false;
  try {
    fn();
  } catch {
    threw = true;
  }
  assert(threw, message);
}

test("new containers persist sanitized document reset templates", () => {
  const stackSession = new Chronicle();
  new Stack(stackSession, [token("a"), token("b")]);
  const stackTemplate = stackSession.state.stack?.resetTemplate;
  assert(ids(stackTemplate ?? []) === "a,b", "Stack reset template should preserve nominal order");
  assertNoMembershipMetadata(stackTemplate, "Stack template must not contain entry metadata");

  const sourceSession = new Chronicle();
  const sourceStack = new Stack(new Chronicle(), [token("x"), token("y")]);
  const source = new Source(sourceSession, [sourceStack]);
  const stackId = source.inspect().stackIds[0];
  const sourceTemplates = sourceSession.state.source?.resetTemplates;
  assert(typeof stackId === "string" && !!sourceTemplates?.[stackId],
    "Source should persist a template for every stable stack ID");
  assert(ids(sourceTemplates![stackId]) === "x,y", "Source template should preserve nominal order");
  assertNoMembershipMetadata(sourceTemplates, "Source templates must not contain entry metadata");
});

test("fromDocument factories do not write and forked facades reset from document metadata", () => {
  const stackSession = new Chronicle();
  new Stack(stackSession, [token("a"), token("b")]);
  const stackFork = stackSession.fork();
  const beforeStackFactory = stackFork.saveToBase64();
  const stack = Stack.fromDocument(stackFork);
  assert(stackFork.saveToBase64() === beforeStackFactory, "Stack.fromDocument must not write");
  stack.draw();
  stack.reset();
  assert(ids(stack.tokens) === "a,b", "Stack reset should read its document template after a fork");

  const sourceSession = new Chronicle();
  const sourceStack = new Stack(new Chronicle(), [token("c"), token("d")]);
  new Source(sourceSession, [sourceStack]);
  const sourceFork = sourceSession.fork();
  const beforeSourceFactory = sourceFork.saveToBase64();
  const source = Source.fromDocument(sourceFork);
  assert(sourceFork.saveToBase64() === beforeSourceFactory, "Source.fromDocument must not write");
  const stackId = source.inspect().stackIds[0];
  source.draw();
  source.reset();
  assert(ids(source.tokens) === "c,d", "Source reset should read document templates after a fork");
  source.removeStackById(stackId);
  assert(source.inspect().stacks === 0, "removeStackById should derive and update persisted membership");
  assert(source.tokens.length === 0, "removeStackById should remove only the selected stack entries");

  const spaceSession = new Chronicle();
  const space = new Space(spaceSession, "table");
  space.createZone("zone");
  const spaceFork = spaceSession.fork();
  const beforeSpaceFactory = spaceFork.saveToBase64();
  const spaceFacade = Space.fromDocument(spaceFork, "table");
  assert(spaceFork.saveToBase64() === beforeSpaceFactory, "Space.fromDocument must not write");
  assert(spaceFacade.zones.includes("zone"), "Space.fromDocument should bind to persisted zones");
});

test("Source inspect uses persisted stack IDs and removeStack delegates by ID", () => {
  const session = new Chronicle();
  const first = new Stack(new Chronicle(), [token("first")]);
  const second = new Stack(new Chronicle(), [token("second")]);
  const source = new Source(session, [first, second]);
  const stackIds = source.inspect().stackIds;
  assert(source.inspect().stacks === stackIds.length, "inspect().stacks should use persisted IDs");

  source.removeStack(second);
  assert(source.inspect().stacks === 1, "removeStack should delegate to removeStackById");
  assert(source.inspect().stackIds[0] === stackIds[0], "Remaining stack ID should stay stable");
  assert(source.tokens.every(item => item._sourceStackId === stackIds[0]),
    "Delegated removal should remove exactly one stack's entries");
});

test("reset fails closed before mutation when templates are missing or incomplete", () => {
  const stackSession = new Chronicle();
  new Stack(stackSession, [token("a")]);
  stackSession.change("remove Stack reset template", doc => { delete doc.stack!.resetTemplate; });
  const stack = Stack.fromDocument(stackSession);
  const beforeStackReset = stackSession.saveToBase64();
  assert(!stack.canReset, "Stack without a template should not be resettable");
  assertThrows(() => stack.reset(), "Stack reset should reject a missing template");
  assert(stackSession.saveToBase64() === beforeStackReset, "Rejected Stack reset must not mutate state");

  const sourceSession = new Chronicle();
  const first = new Stack(new Chronicle(), [token("a")]);
  const second = new Stack(new Chronicle(), [token("b")]);
  new Source(sourceSession, [first, second]);
  const idsBefore = new Source(sourceSession, [], { autoInit: false }).inspect().stackIds;
  sourceSession.change("remove one Source reset template", doc => {
    delete doc.source!.resetTemplates![idsBefore[1]];
  });
  const source = Source.fromDocument(sourceSession);
  const beforeSourceReset = sourceSession.saveToBase64();
  assertThrows(() => source.reset(), "Source reset should reject incomplete templates");
  assert(sourceSession.saveToBase64() === beforeSourceReset, "Rejected Source reset must not mutate state");
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

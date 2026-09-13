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

import { getOrCreateSession, MCP_SESSION_CONFIG, __mcpSessionTestHooks } from '../cli/commands/mcp.js';

let passed = 0;
let failed = 0;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function runTest(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    failed++;
    console.error(`  ✗ ${name}`);
    console.error(`    ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function runTests(): Promise<void> {
  console.log('MCP session lifecycle tests\n');

  await runTest('session IDs remain unique when created in the same millisecond', async () => {
    const originalNow = Date.now;
    Date.now = () => 1234567890;
    try {
      const ids = new Set<string>();
      for (let i = 0; i < MCP_SESSION_CONFIG.maxSessions + 2; i++) {
        getOrCreateSession(i % 2 === 0 ? 'blackjack' : 'cuttle');
        for (const id of __mcpSessionTestHooks.getSessionIds()) ids.add(id);
      }
      assert(ids.size === MCP_SESSION_CONFIG.maxSessions + 2, 'Node-native IDs should not collide at one timestamp');
      assert(
        __mcpSessionTestHooks.getSessionIds().length <= MCP_SESSION_CONFIG.maxSessions,
        'session map should remain within its configured bound',
      );
    } finally {
      Date.now = originalNow;
      await __mcpSessionTestHooks.clearSessions();
    }
  });

  await runTest('idle eviction cleans the active engine and session map', async () => {
    const session = getOrCreateSession('blackjack');
    let shutdownCalls = 0;
    const originalShutdown = session.engine.shutdown;
    session.engine.shutdown = async () => {
      shutdownCalls++;
    };

    try {
      const evicted = __mcpSessionTestHooks.evictIdleSessions(
        session.lastUsedAt + MCP_SESSION_CONFIG.idleTimeoutMs,
      );
      assert(evicted === 1, 'one expired session should be evicted');
      assert(__mcpSessionTestHooks.getSessionIds().length === 0, 'eviction should remove the session from the map');
      assert(shutdownCalls === 1, 'eviction should invoke Engine.shutdown()');
    } finally {
      session.engine.shutdown = originalShutdown;
      await __mcpSessionTestHooks.clearSessions();
    }
  });

  await __mcpSessionTestHooks.clearSessions();
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

void runTests();

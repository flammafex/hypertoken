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
import { BlackjackMCPGame } from '../mcp/games/blackjack-mcp.js';
import { CuttleMCPGame } from '../mcp/games/cuttle-mcp.js';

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

  await runTest('Blackjack MCP shows only the up card, checks actions and replaces a match', async () => {
    const game = new BlackjackMCPGame();
    try {
      const opening = await game.deal(44);
      assert(opening.includes('[hidden]') && opening.includes('insurance'), 'insurance must precede the peek');
      await game.play('stand');
      assert(game.describe() === opening, 'invalid actions leave the menu intact');
      const result = await game.play('insurance');
      assert(result.includes('Push') && result.includes('1010') && !result.includes('[hidden]'), 'insured push pays once');
      assert((await game.deal(0)).includes('Bankroll: 990'), 'new deal starts with fresh funds');
      assert((await game.play('stand')).includes('Bankroll: 1010'), 'standing uses table settlement');
    } finally {
      await game.dispose();
    }
  });

  await runTest('Cuttle only exposes the human menu and rejects concurrent and previous-match choices', async () => {
    const game = new CuttleMCPGame();
    try {
      const { text: first } = await game.newGame('classic', 42);
      assert(first.includes('Player 0 (you)') && /Player 1:.*\n  Hand: \d+ cards/.test(first), 'private hand exposed');
      assert(game.listActions().startsWith('Menu 1\n0.'), 'expected an indexed decision');
      assert((await game.pickAction(999, 1)).isError, 'out-of-bounds choice accepted');
      assert(game.describe() === first, 'invalid index changed the game');
      const [result, duplicate] = await Promise.all([game.pickAction(0, 1), game.pickAction(0, 1)]);
      assert(!result.isError && result.text.includes('Menu 2') && duplicate.isError, 'two decisions were accepted');
      const { text: replacement } = await game.newGame('classic', 42);
      assert((await game.pickAction(0, 1)).isError && game.describe() === replacement, 'old menu was reused');
    } finally {
      await game.dispose();
    }
    assert(game.describe().includes('No game in progress'), 'seat retained after disposal');
  });

  await runTest('idle eviction disposes the actual Blackjack match and clears the session map', async () => {
    const session = getOrCreateSession('blackjack');
    if (!(session.game instanceof BlackjackMCPGame)) throw new Error('Expected Blackjack');
    await session.game.deal(0);

    try {
      const evicted = __mcpSessionTestHooks.evictIdleSessions(
        session.lastUsedAt + MCP_SESSION_CONFIG.idleTimeoutMs,
      );
      assert(evicted === 1, 'one expired session should be evicted');
      assert(__mcpSessionTestHooks.getSessionIds().length === 0, 'eviction should remove the session from the map');
      assert(session.game.describe().includes('No game in progress'), 'eviction should release the seat');
    } finally {
      await __mcpSessionTestHooks.clearSessions();
    }
  });

  await __mcpSessionTestHooks.clearSessions();
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

void runTests();

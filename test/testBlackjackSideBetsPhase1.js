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

import { BlackjackGame } from '../examples/blackjack/blackjack-game-browser.js';
import { MultiplayerBlackjackGame } from '../examples/blackjack/web/multiplayer-blackjack-game.js';

let passed = 0;
let failed = 0;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function throws(fn, message) {
  let didThrow = false;
  try { fn(); } catch { didThrow = true; }
  assert(didThrow, message);
}

function card(rank, suit = 'spades') {
  const value = rank === 'A' ? [1, 11] : [Number(rank) >= 2 && Number(rank) <= 10 ? Number(rank) : 10];
  return { meta: { rank, suit, value, color: ['hearts', 'diamonds'].includes(suit) ? 'red' : 'black' }, faceUp: true };
}

function setStandaloneShoe(game, playerOne, playerTwo, hole, up, ...nextCards) {
  game.needsBurn = false;
  game.shoe = [card('2'), ...nextCards, up, hole, playerTwo, playerOne];
}

async function runTest(name, fn) {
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

const allIds = ['perfectPairs', 'twentyOnePlus3', 'luckyLadies', 'busterBlackjack'];
const allOffers = { schemaVersion: 1, rulesetVersion: 'blackjack-side-bets-v1', offeredSideBetIds: allIds };

await runTest('default tables have no offers and immutable normalized config', () => {
  const game = new BlackjackGame();
  const state = game.getGameState();
  assert(JSON.stringify(state.tableConfig) === JSON.stringify({
    schemaVersion: 1,
    rulesetVersion: 'blackjack-side-bets-v1',
    offeredSideBetIds: []
  }), 'default table config should offer no side bets');
  assert(Object.isFrozen(state.tableConfig) && Object.isFrozen(state.tableConfig.offeredSideBetIds), 'table config must be frozen');
  throws(() => game.placeSideBet('perfectPairs', 5), 'unoffered side bet should be rejected');
});

await runTest('valid config is accepted while unknown and malformed configs are rejected', () => {
  const standalone = new BlackjackGame({ tableConfig: allOffers });
  const multiplayer = new MultiplayerBlackjackGame({ numPlayers: 1, tableConfig: allOffers });
  assert(standalone.getGameState().tableConfig.offeredSideBetIds.length === 4, 'standalone offers should be normalized');
  assert(multiplayer.getGameState().tableConfig.offeredSideBetIds.length === 4, 'multiplayer offers should be normalized');
  throws(() => new BlackjackGame({ tableConfig: { offeredSideBetIds: ['royalMatch'] } }), 'Royal Match must not be supported');
  throws(() => new BlackjackGame({ tableConfig: { schemaVersion: 2 } }), 'unknown schema should be rejected');
  throws(() => new BlackjackGame({ tableConfig: { offeredSideBetIds: 'perfectPairs' } }), 'malformed offers should be rejected');
});

await runTest('each supported bet enforces its catalog limits and Buster main-bet cap', () => {
  const limits = { perfectPairs: [5, 50], twentyOnePlus3: [5, 50], luckyLadies: [5, 25], busterBlackjack: [5, 50] };
  for (const id of allIds) {
    const game = new BlackjackGame({ initialBankroll: 500, tableConfig: allOffers });
    game.placeBet(100);
    throws(() => game.placeSideBet(id, limits[id][0] - 1), `${id} minimum should be enforced`);
    throws(() => game.placeSideBet(id, limits[id][1] + 1), `${id} maximum should be enforced`);
    game.placeSideBet(id, limits[id][0]);
    game.resetSideBets();
  }
  const buster = new BlackjackGame({ initialBankroll: 100, tableConfig: allOffers });
  buster.placeBet(10);
  throws(() => buster.placeSideBet('busterBlackjack', 15), 'Buster must not exceed the main bet');
  throws(() => buster.placeSideBet('busterBlackjack', Number.NaN), 'non-finite wagers should be rejected');

  const multiplayer = new MultiplayerBlackjackGame({ numPlayers: 1, initialBankroll: 100, tableConfig: allOffers });
  multiplayer.setPlayerBet(0, 10);
  throws(() => multiplayer.setPlayerSideBet(0, 'luckyLadies', 4), 'multiplayer limits should be enforced');
  multiplayer.setPlayerSideBet(0, 'luckyLadies', 5);
  multiplayer.clearPlayerSideBets(0);
  assert(multiplayer.getPlayerSideBetsTotal(0) === 0, 'multiplayer reset should clear wagers');
});

await runTest('immediate result records are standardized and reset preserves table config', () => {
  const game = new BlackjackGame({ initialBankroll: 100, tableConfig: allOffers });
  game.placeBet(10);
  game.placeSideBet('perfectPairs', 5);
  game.playerHand = [card('5', 'spades'), card('5', 'spades')];
  game.dealerHand = [card('6'), card('7')];
  const result = game.resolveSideBets().perfectPairs;
  for (const field of ['outcomeId', 'won', 'stake', 'multiplier', 'totalReturn', 'settlementPhase']) {
    assert(Object.prototype.hasOwnProperty.call(result, field), `result should contain ${field}`);
  }
  assert(result.won && result.totalReturn === 155 && result.settlementPhase === 'initial-deal', 'Perfect Pairs result should settle deterministically');
  const config = game.tableConfig;
  game.resetSideBets();
  assert(JSON.stringify(game.getGameState().pendingSideBets) === JSON.stringify({ perfectPairs: 0, twentyOnePlus3: 0, luckyLadies: 0, busterBlackjack: 0 }), 'reset should clear wagers');
  assert(game.tableConfig === config, 'reset must preserve immutable table config');
});

await runTest('Buster forces dealer completion after a terminal main hand', () => {
  const game = new BlackjackGame({ initialBankroll: 100, numDecks: 1, tableConfig: allOffers });
  game.placeBet(10);
  game.placeSideBet('busterBlackjack', 5);
  setStandaloneShoe(game, card('9'), card('7'), card('10'), card('6'), card('10'));
  game.deal();
  game.stand();
  const result = game.getGameState().sideBetResults.busterBlackjack;
  assert(result && result.won && result.outcomeId === '3-cards', 'Buster should settle after dealer completion');
  assert(result.totalReturn === 15 && result.settlementPhase === 'dealer-completion', 'Buster return and phase should be standardized');
});

await runTest('multiplayer Buster settles after dealer completion when the human hand is terminal', () => {
  const game = new MultiplayerBlackjackGame({
    numPlayers: 1,
    humanPlayerIndex: 0,
    initialBankroll: 100,
    numDecks: 1,
    tableConfig: {
      schemaVersion: 1,
      rulesetVersion: 'blackjack-side-bets-v1',
      offeredSideBetIds: ['busterBlackjack']
    }
  });
  game.setPlayerBet(0, 10);
  game.setPlayerSideBet(0, 'busterBlackjack', 5);
  setStandaloneShoe(game, card('A'), card('10'), card('10'), card('6'), card('10'));

  game.deal();

  const state = game.getGameState();
  const player = state.players[0];
  const result = player.sideBetResults.busterBlackjack;
  assert(player.isHuman && player.hand.blackjack && player.status === 'done', 'human main hand should resolve terminally');
  assert(state.phase === 'results' && state.dealer.cards.length === 3 && state.dealer.busted, 'dealer should complete and bust for Buster settlement');
  for (const field of ['outcomeId', 'won', 'stake', 'multiplier', 'totalReturn', 'settlementPhase']) {
    assert(Object.prototype.hasOwnProperty.call(result, field), `multiplayer result should contain ${field}`);
  }
  assert(result.won && result.outcomeId === '3-cards', 'multiplayer Buster should record the standardized outcome');
  assert(result.stake === 5 && result.multiplier === 2 && result.totalReturn === 15 && result.settlementPhase === 'dealer-completion', 'multiplayer Buster should settle the correct return and phase');
});

console.log(`\nBlackjack Phase 1 side-bet tests: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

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

function card(rank, suit = 'spades') {
  const value = rank === 'A' ? [1, 11] : [Number(rank) >= 2 && Number(rank) <= 10 ? Number(rank) : 10];
  return {
    id: `${suit}-${rank}`,
    label: rank,
    meta: { suit, rank, value, color: 'black' },
    char: rank,
    faceUp: true,
  };
}

function setStandaloneShoe(game, playerOne, playerTwo, hole, up, ...nextCards) {
  game.needsBurn = false;
  // draw() pops from the end: player cards, then [hole, up].
  game.shoe = [card('2'), ...nextCards, up, hole, playerTwo, playerOne];
}

function setMultiplayerShoe(game, playerOne, hole, playerTwo, up, ...nextCards) {
  game.needsBurn = false;
  // Multiplayer deals one card to each player before each dealer card.
  game.shoe = [card('2'), ...nextCards, up, playerTwo, hole, playerOne];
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

await runTest('browser game peeks a ten-valued up card and ends on dealer natural', () => {
  const game = new BlackjackGame({ numDecks: 1, initialBankroll: 100, minBet: 5 });
  game.placeBet(10);
  setStandaloneShoe(game, card('9'), card('7'), card('A'), card('K'), card('5'));

  const state = game.deal();
  assert(state.gameOver, 'dealer natural should end the round');
  assert(state.result === 'dealer', 'dealer natural should beat a non-natural player hand');
  assert(state.dealerHand.cards.length === 2, 'dealer natural must not draw');
  assert(state.dealerHand.cards[0].faceUp, 'dealer hole card should be revealed');
});

await runTest('browser game preserves insurance before peeking an ace up card', () => {
  const game = new BlackjackGame({ numDecks: 1, initialBankroll: 100, minBet: 5 });
  game.placeBet(10);
  setStandaloneShoe(game, card('9'), card('7'), card('K'), card('A'), card('5'));

  const initial = game.deal();
  assert(initial.canInsurance, 'ace up card should offer insurance');
  assert(!initial.gameOver, 'dealer peek waits for the insurance decision');

  const resolved = game.declineInsurance();
  assert(resolved.dealerHasBlackjack, 'ace up card should find the ten-valued hole card');
  assert(resolved.gameOver && resolved.result === 'dealer', 'dealer natural should end before player action');
  assert(resolved.dealerHand.cards.length === 2, 'dealer natural must not draw');
});

await runTest('browser player blackjack settles without dealer auto-draw', () => {
  const game = new BlackjackGame({ numDecks: 1, initialBankroll: 100, minBet: 5 });
  game.placeBet(10);
  setStandaloneShoe(game, card('A'), card('K'), card('6'), card('9'), card('K'));

  const state = game.deal();
  assert(state.gameOver && state.result === 'agent-blackjack', 'player blackjack should settle immediately');
  assert(state.dealerHand.cards.length === 2, 'dealer must not draw against player blackjack');
});

await runTest('multiplayer player blackjack settles without dealer auto-draw', () => {
  const game = new MultiplayerBlackjackGame({
    numPlayers: 1,
    numDecks: 1,
    initialBankroll: 100,
    minBet: 5,
    humanPlayerIndex: 0,
  });
  game.setPlayerBet(0, 10);
  setMultiplayerShoe(game, card('A'), card('6'), card('K'), card('9'), card('K'));

  const state = game.deal();
  assert(state.phase === 'results', 'initial player blackjack should resolve the round');
  assert(state.players[0].result === 'player-blackjack', 'player blackjack should win against a non-natural dealer');
  assert(state.dealer.cards.length === 2, 'dealer must not draw against player blackjack');
});

await runTest('multiplayer ten-valued up card peeks for a dealer natural', () => {
  const game = new MultiplayerBlackjackGame({
    numPlayers: 1,
    numDecks: 1,
    initialBankroll: 100,
    minBet: 5,
    humanPlayerIndex: 0,
  });
  game.setPlayerBet(0, 10);
  setMultiplayerShoe(game, card('9'), card('A'), card('7'), card('K'), card('5'));

  const state = game.deal();
  assert(state.phase === 'results', 'dealer ten natural should end before player turns');
  assert(state.players[0].result === 'dealer', 'dealer natural should beat a non-natural player hand');
  assert(state.dealer.cards.length === 2, 'dealer natural must not draw');
});

await runTest('multiplayer ace natural is checked after insurance and ends the round', () => {
  const game = new MultiplayerBlackjackGame({
    numPlayers: 1,
    numDecks: 1,
    initialBankroll: 100,
    minBet: 5,
    humanPlayerIndex: 0,
  });
  game.setPlayerBet(0, 10);
  setMultiplayerShoe(game, card('9'), card('K'), card('7'), card('A'), card('5'));

  const initial = game.deal();
  assert(initial.phase === 'insurance', 'ace up card should enter insurance');
  const resolved = game.declineInsurance(0);
  assert(resolved.phase === 'results', 'dealer natural should end before player turns');
  assert(resolved.dealerBlackjack, 'insurance resolution should report dealer blackjack');
  assert(resolved.dealer.cards.length === 2, 'dealer natural must not draw');
});

console.log(`\nBlackjack browser tests: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

/*
 * Copyright 2026 The Carpocratian Church of Commonality and Equality, Inc.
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

import { createHumanAdapter } from 'hypertoken-monorepo';
import { blackjack, nextBlackjackRound } from '../BlackjackGame.js';
import { createBlackjackBot } from '../BlackjackBot.js';
import {
  DAlembertStrategy, FibonacciStrategy, FlatBettingStrategy, LabouchereStrategy,
  MartingaleStrategy, PercentageBettingStrategy, ProgressiveBettingStrategy,
} from '../blackjack-betting.js';
export { handTotal, rank, suit, sideBetCatalog } from '../BlackjackCards.js';
export { CHIP_DENOMINATIONS } from '../chip-stack.js';

export function bettingStrategy(name) {
  const factories = {
    flat: () => new FlatBettingStrategy(10),
    martingale: () => new MartingaleStrategy(10),
    progressive: () => new ProgressiveBettingStrategy(10),
    percentage: () => new PercentageBettingStrategy(),
    dalembert: () => new DAlembertStrategy(),
    fibonacci: () => new FibonacciStrategy(),
    labouchere: () => new LabouchereStrategy(),
  };
  return factories[name]?.();
}

// The controller returns only the human menu. The shoe and the other
// seats' private projections stay here, even during computer turns.
export function openTable({ names, human, seed, bankroll, rules }) {
  const bot = createBlackjackBot('table');
  let options = { ...rules, players: names.map(name => ({ name, bankroll })) };
  let match;
  let seat;

  async function menu() {
    const frame = seat.observe();
    if (frame.status.phase === 'finished') {
      options = nextBlackjackRound(match.state);
      await match.close();
      match = seat = undefined;
    }
    return frame;
  }

  return {
    async deal(bet, sideBets) {
      if (match) throw new Error('Finish the current round first.');
      const players = options.players.map(p => {
        if (p.name === human) return { ...p, bet, sideBets };
        const amount = Math.min(rules.maxBet, Math.max(rules.minBet, 10), Math.floor(p.bankroll));
        return { ...p, bet: amount < rules.minBet ? 0 : amount };
      });
      const round = options.continuation?.round ?? 1;
      match = await blackjack.create({ ...options, players }, { seed: seed == null ? undefined : (seed + round - 1) >>> 0 });
      seat = createHumanAdapter(match.forPlayer(human));
      return menu();
    },
    async play(menuId, index) {
      const result = await seat.play(menuId, index);
      if (result.status !== 'accepted') throw new Error('That choice is no longer available.');
      return menu();
    },
    async playBot() {
      const [name] = match.status().activePlayers;
      if (name === human) throw new Error('Waiting for the player.');
      const session = match.forPlayer(name);
      const observation = session.observe();
      const result = await session.play(observation.legalMoves[bot(observation)]);
      if (result.status !== 'accepted') throw new Error('Unable to play the computer turn.');
      return menu();
    },
    async close() {
      await match?.close();
      match = seat = undefined;
    },
  };
}

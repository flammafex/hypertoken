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
import { cuttle, cuttleAction, seatId } from '../CuttleGame.js';
import { selectBestAction } from './cuttle-bot.js';

/** A local host exposes just the human menu and public result of each bot decision. */
export async function openTable(variant, seat) {
  const match = await cuttle.create({ variant });
  const human = createHumanAdapter(match.forPlayer(seatId(seat)), (move, { view }) => cuttleAction(move, view.phase));
  return {
    observe: human.observe,
    async play(menuId, action) {
      const menu = human.observe();
      const index = menu.choices.findIndex(c => c.label === action);
      const result = await human.play(menuId, index);
      return result.status === 'accepted';
    },
    async playBot() {
      const status = match.status();
      if (status.phase !== 'playing' || status.activePlayers[0] === seatId(seat)) return;
      const bot = match.forPlayer(status.activePlayers[0]);
      const { view, legalMoves } = bot.observe();
      const options = legalMoves.filter(m => m.type !== 'peek');
      const labels = options.map(m => cuttleAction(m, view.phase));
      const action = selectBestAction(labels, view);
      const move = options[labels.indexOf(action)];
      if (!move || (await bot.play(move)).status !== 'accepted') return;
      return {
        player: view.phase === 'royal_response' && move.type === 'pass' ? null : view.seat,
        message: human.observe().view.lastAction,
        effect: ['oneoff', 'scuttle', 'counter', 'joker'].includes(move.type),
      };
    },
    async close() {
      await match.whenIdle();
      await match.close();
    },
  };
}

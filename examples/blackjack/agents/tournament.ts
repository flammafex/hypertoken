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

import { simulateMatch } from "hypertoken-monorepo";
import { blackjack, createBlackjackBot, handTotal } from "../index.js";

const rounds = Number(process.argv[2] ?? 1000);
const seed = Number(process.argv[3] ?? 42);
if (!Number.isSafeInteger(rounds) || rounds < 1 || seed !== (seed >>> 0)) throw new RangeError("Expected rounds and seed");
for (const style of ["basic", "conservative", "aggressive", "always-hit"] as const) {
  const agents = { Player: createBlackjackBot(style) };
  const score = { wins: 0, losses: 0, pushes: 0, blackjacks: 0, busts: 0, net: 0 };
  for (let i = 0; i < rounds; i++) {
    const match = await blackjack.create({}, { seed: (seed + i) >>> 0 });
    try {
      const result = await simulateMatch(match, { agents, maxDecisions: 32 });
      if (result.status !== "finished") throw new Error(`Simulation ${result.status}`);
      const [p] = match.state.players;
      const change = p.bankroll - p.opening;
      score.net += change;
      score[change > 0 ? "wins" : change < 0 ? "losses" : "pushes"]++;
      score.blackjacks += Number(p.hands[0].result === "agent-blackjack");
      score.busts += Number(handTotal(p.hands[0].cards).busted);
    } finally {
      await match.close();
    }
  }
  process.stdout.write(`${style}: ${JSON.stringify(score)}\n`);
}

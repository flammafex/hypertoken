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

import { createInterface } from "node:readline";
import { createHumanAdapter } from "hypertoken-monorepo";
import { blackjack, nextBlackjackRound, type BlackjackConfig, type BlackjackMatch } from "./BlackjackGame.js";
import { formatBlackjack } from "./BlackjackMenu.js";
import { addChip, chipStackTotal, formatChipStack, parseChipDenomination, undoChip } from "./chip-stack.js";

const args = process.argv.slice(2);
const seed = args.includes("--seed") ? Number(args[args.indexOf("--seed") + 1]) : undefined;
if (seed !== undefined && (seed >>> 0) !== seed) throw new RangeError("Expected an unsigned 32-bit seed");
const input = createInterface({ input: process.stdin, output: process.stdout });
const lines = input[Symbol.asyncIterator]();
async function ask(prompt: string) {
  process.stdout.write(prompt);
  const line = await lines.next();
  return line.done ? "q" : line.value.trim().toLowerCase();
}

async function wager(bankroll: number) {
  const max = Math.min(500, bankroll);
  let stack: number[] = [];
  while (true) {
    const answer = await ask(`Bankroll ${bankroll} · bet 5–${max} [${Math.min(10, Math.floor(max))}], chip <value>, undo, clear, deal or q: `);
    if (answer === "q") return;
    const chip = /^(?:chip|add)\s+(.+)$/.exec(answer);
    if (chip) {
      const amount = parseChipDenomination(chip[1]);
      if (!amount || chipStackTotal(stack) + amount > max) {
        process.stdout.write("Choose a chip within the table limit and your bankroll.\n");
        continue;
      }
      stack = addChip(stack, amount);
    } else if (answer === "undo") stack = undoChip(stack);
    else if (answer === "clear") stack = [];
    else {
      const bet = answer === "deal" || (!answer && stack.length) ? chipStackTotal(stack)
        : stack.length ? NaN : answer ? Number(answer.replace(/^\$/, "")) : Math.min(10, Math.floor(max));
      if (Number.isSafeInteger(bet * 2) && bet >= 5 && bet <= max) return bet;
      process.stdout.write("Enter a bet in half-dollar increments, or use deal to confirm your chips.\n");
      continue;
    }
    process.stdout.write(`${formatChipStack(stack)}\n`);
  }
}

let options: BlackjackConfig = {
  variant: args.includes("--european") ? "european" : "american", allowLateSurrender: true,
};
let match: BlackjackMatch | undefined;
let bankroll = 1000;
try {
  rounds: while (bankroll >= 5) {
    const bet = await wager(bankroll);
    if (bet === undefined) break;
    const round = options.continuation?.round ?? 1;
    const players = [{ name: "Player", bankroll, bet }];
    match = await blackjack.create({ ...options, players }, { seed: seed === undefined ? undefined : (seed + round - 1) >>> 0 });
    const human = createHumanAdapter(match.forPlayer("Player"));
    while (true) {
      const menu = human.observe();
      process.stdout.write(`\n${formatBlackjack(menu)}\n`);
      if (menu.status.phase === "finished") break;
      const command = await ask("Action name or number (q to leave): ");
      if (command === "q") break rounds;
      const choice = menu.choices.find(c => c.move.type === command || String(c.index) === command);
      if (!choice) continue;
      const outcome = await human.play(menu.menuId, choice.index);
      if (outcome.status !== "accepted") throw new Error(`Blackjack move ${outcome.status}`);
    }
    options = nextBlackjackRound(match.state);
    bankroll = match.state.players[0].bankroll;
    await match.close();
    match = undefined;
  }
} finally {
  input.close();
  await match?.close();
}

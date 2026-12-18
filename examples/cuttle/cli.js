#!/usr/bin/env node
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

import { createInterface } from "node:readline/promises";
import { createHumanAdapter } from "hypertoken-monorepo";
import { CUTTLE_SEATS, cuttle, seatId } from "./CuttleGame.js";
import { cuttleLabel, formatCuttle, randomTurn } from "./CuttleMenu.js";

const args = process.argv.slice(2);
const variant = args.includes("--variant") ? args[args.indexOf("--variant") + 1] : "classic";
if (!Object.hasOwn(CUTTLE_SEATS, variant)) throw new Error("Choose classic, standard, cutthroat or team");
const count = CUTTLE_SEATS[variant];
const rl = createInterface({ input: process.stdin, output: process.stdout });

async function play(seat) {
  const game = await cuttle.create({ variant });
  try {
    const human = createHumanAdapter(game.forPlayer(seatId(seat)), cuttleLabel);
    const history = [];
    for (;;) {
      const status = game.status();
      const menu = human.observe();
      if (status.phase === "finished") {
        console.info(formatCuttle(menu.view));
        return;
      }
      const [actor] = status.activePlayers;
      const waiting = actor !== menu.player;
      if (!waiting || menu.choices.length) {
        console.info(history.slice(-5).join("\n"), "\n" + formatCuttle(menu.view));
        for (const { index, label } of menu.choices) console.info(`${index + 1}. ${label}`);
        const input = (await rl.question(waiting ? "Peek, Enter to continue or q: " : "Choose action or q: ")).trim();
        if (input === "q" || input === "quit") return;
        if (!waiting || input) {
          const choice = menu.choices[Number(input) - 1];
          if (!choice) continue;
          if (choice.move.type === "oneoff" && ["A", "6"].includes(
            menu.view.players[seat].hand.find(c => c.id === choice.move.payload.cardId)?.rank
          ) && (await rl.question("Clear the table? (y/n): ")).trim() !== "y") continue;
          const result = await human.play(menu.menuId, choice.index);
          if (result.status === "accepted") history.push(human.observe().view.lastAction);
          continue;
        }
      }
      const bot = game.forPlayer(actor);
      const obs = bot.observe();
      const result = await bot.play(obs.legalMoves[randomTurn(obs, Math.random)]);
      if (result.status !== "accepted") throw new Error("Bot could not move");
      history.push(human.observe().view.lastAction);
    }
  } finally { await game.close(); }
}

try {
  for (;;) {
    console.info(`Cuttle (${variant}) · Player 1 goes first.`);
    const seats = count === 2 ? [1, 0] : Array.from({ length: count }, (_, i) => i);
    seats.forEach((seat, i) => console.info(`${i + 1}. Play as Player ${seat}`));
    console.info(`${count + 1}. Rules\n${count + 2}. Quit`);
    const choice = await rl.question("Choose option: ");
    if (choice === "q" || Number(choice) === count + 2) break;
    if (Number(choice) === count + 1) {
      console.info("Reach your goal with A–10. Kings lower the goal. Scuttle points with a higher card.",
        "\nQueens protect, Jacks transfer points and Eights show hands. Twos counter one-offs.",
        "\nA clears points, 3 retrieves, 4 forces discards, 5 draws, 6 clears permanents, 7 forces play, 9 returns a permanent.",
        "\nSee examples/cuttle/README.md for variants.");
      continue;
    }
    const seat = seats[Number(choice) - 1];
    if (seat === undefined) continue;
    await play(seat);
    if ((await rl.question("Play again? (y/n): ")).trim() !== "y") break;
  }
} finally { rl.close(); }

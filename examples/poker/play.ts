#!/usr/bin/env npx tsx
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

/**
 * Interactive Texas Hold'em Poker CLI
 *
 * Play heads-up poker against a heuristic bot opponent. Each hand is one
 * match; chips carry from hand to hand until one seat is out of chips.
 *
 * Usage:
 *   npx tsx examples/poker/play.ts
 *   npm run poker
 */

import * as readline from "readline";
import { mulberry32 } from "hypertoken-monorepo/engine";
import { createHumanAdapter, type DeepReadonly, type PlayerAdapter, type PlayerMenu, type PlayerObservation, type PlayerSession } from "hypertoken-monorepo";
import { formatCards } from "./HandEvaluator.js";
import { createPokerBot, type PokerBot } from "./PokerBot.js";
import {
  poker, nextPokerHand, pokerActionId, pokerActionOptions, POKER_ACTIONS,
  type PokerActionDescription, type PokerConfig, type PokerMatch, type PokerMove, type PokerMoves, type PokerPlayerView,
} from "./PokerGame.js";

const YOU = "You";
const BOT = "Bot";

/** Thrown when stdin ends while the game is waiting for input. */
class InputClosed extends Error {}

const input = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});
// Buffer lines so scripted (piped) input is not lost while the bot "thinks".
const lines = input[Symbol.asyncIterator]();

async function prompt(question: string): Promise<string> {
  process.stdout.write(question);
  const next = await lines.next();
  if (next.done) throw new InputClosed();
  return next.value;
}

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function clearScreen(): void {
  console.clear();
}

type Observation = PlayerObservation<PokerPlayerView, PokerMoves>;

/** The choice label, with the chips the action adds to the pot. */
function moveLabel(move: PokerMove, observation: Observation): string {
  const { view } = observation;
  const id = pokerActionId(view.actionMode, move);
  const option = pokerActionOptions(view)[id];
  if (!option) return move.type;
  return option.amount > 0 ? `${option.label} ($${option.amount})` : option.label;
}

/** The plain label of a move that has already been made. */
function pastMoveLabel(view: DeepReadonly<PokerPlayerView>, move: DeepReadonly<PokerMove>): string {
  const description: PokerActionDescription | undefined = POKER_ACTIONS[view.actionMode][pokerActionId(view.actionMode, move)];
  return description?.label ?? move.type;
}

/** Render the table from the human's observation only. */
function renderTable(observation: Observation): void {
  const { view, status } = observation;
  const active = status.phase === "playing" ? status.activePlayers : [];

  console.log("\n╔════════════════════════════════════════════════════════╗");
  console.log("║              TEXAS HOLD'EM POKER                       ║");
  console.log("╚════════════════════════════════════════════════════════╝\n");
  console.log(`  Hand #${view.handNumber}   Blinds: $${view.smallBlind} / $${view.bigBlind}\n`);

  // Community cards
  console.log("  ┌─────────────────────────────────────────┐");
  if (view.communityCards.length > 0) {
    console.log(`  │  Board: ${formatCards([...view.communityCards]).padEnd(30)}│`);
  } else {
    console.log("  │  Board: [Preflop - no cards yet]       │");
  }
  console.log(`  │  Pot: $${view.pot.toString().padEnd(32)}│`);
  console.log("  └─────────────────────────────────────────┘\n");

  // Players: the human first, then the opponent.
  const seats = [
    { seat: view.player, cards: `Cards: ${formatCards([...view.holeCards])}` },
    {
      seat: view.opponent,
      cards: `Cards: ${view.opponentHoleCards ? formatCards([...view.opponentHoleCards]) : "[?] [?]"}`,
    },
  ];
  for (const { seat, cards } of seats) {
    const position = view.dealer === seat.name ? " (BTN)" : " (BB)";
    const state = seat.folded ? " [FOLDED]" : seat.allIn ? " [ALL-IN]" : "";
    const arrow = active.includes(seat.name) ? " ◄──" : "";
    console.log(`  ${seat.name}${position}${state}${arrow}`);
    console.log(`    ${cards}`);
    console.log(`    Chips: $${seat.chips}  |  Bet: $${seat.currentBet}`);
    console.log("");
  }

  console.log(`  Phase: ${view.phase.toUpperCase()}`);
  if (view.lastAction) {
    console.log(`  Last action: ${view.lastAction.player} ${pastMoveLabel(view, view.lastAction.move)}`);
  }

  if (status.phase === "finished") {
    if (view.isSplit) {
      console.log(`\n  ★ Split pot: ${view.winners.join(" & ")} (${view.winningHand}) ★`);
    } else if (view.winner) {
      console.log(`\n  ★ Winner: ${view.winner} (${view.winningHand}) ★`);
    }
  }
}

/** Ask the human for one action from a numbered menu until it is accepted. */
async function humanTurn(adapter: PlayerAdapter<PlayerMenu<PokerPlayerView, PokerMoves>>): Promise<void> {
  const menu = adapter.observe();
  console.log("\n  Your turn! Choose an action:");
  console.log(`  ${menu.choices.map((choice, i) => `${i + 1}) ${choice.label}`).join("  ")}`);

  while (true) {
    const answer = await prompt("\n  Enter action number: ");
    const number = parseInt(answer, 10);
    if (!Number.isInteger(number) || number < 1 || number > menu.choices.length) {
      console.log(`  Invalid input. Enter a number 1-${menu.choices.length}.`);
      continue;
    }

    const outcome = await adapter.play(menu.menuId, menu.choices[number - 1].index);
    if (outcome.status === "accepted") return;
    // A stale menu means the position changed; re-render from a fresh observation.
    if (outcome.status === "rejected" && outcome.code === "STALE_POSITION") return;
    if (outcome.status === "failed") throw new Error("The move could not be applied.");
    console.log("  That action is not available. Try again.");
  }
}

/** Play one hand to completion. Returns the human's final observation. */
async function playHand(
  you: PlayerSession<PokerPlayerView, PokerMoves>,
  botSession: PlayerSession<PokerPlayerView, PokerMoves>,
  bot: PokerBot,
  random: { next: () => number },
): Promise<Observation> {
  const adapter = createHumanAdapter(you, moveLabel);

  while (true) {
    const observation = you.observe();
    clearScreen();
    renderTable(observation);

    if (observation.status.phase === "finished") return observation;

    if (observation.status.activePlayers.includes(YOU)) {
      await humanTurn(adapter);
    } else {
      console.log("\n  Bot is thinking...");
      await delay(800);

      const botObservation = botSession.observe();
      const index = bot(botObservation, random);
      const move = botObservation.legalMoves[index];
      if (!move) throw new Error("The bot chose an illegal move.");
      const outcome = await botSession.play(move);
      if (outcome.status !== "accepted") throw new Error(`The bot's move was ${outcome.status}.`);

      console.log(`  Bot chose: ${moveLabel(move, botObservation)}`);
      await delay(500);
    }
  }
}

async function main(): Promise<void> {
  console.clear();
  console.log("\n  Welcome to Texas Hold'em Poker!");
  console.log("  ================================\n");
  console.log("  You'll play heads-up against a bot opponent.");
  console.log("  Starting chips: $100 each");
  console.log("  Blinds: $1 / $2\n");

  await prompt("  Press Enter to start...");

  const bot = createPokerBot("balanced");
  const random = { next: mulberry32(Date.now()) };

  let config: PokerConfig = {
    playerNames: [YOU, BOT],
    startingChips: 100,
    smallBlind: 1,
    bigBlind: 2,
  };
  let playAgain = true;

  while (playAgain) {
    const match: PokerMatch = await poker.create(config);
    let final: Observation;
    let following: PokerConfig;
    try {
      final = await playHand(match.forPlayer(YOU), match.forPlayer(BOT), bot, random);
      following = nextPokerHand(match.state);
    } finally {
      await match.whenIdle();
      await match.close();
    }

    // Check if anyone is busted
    const you = final.view.player;
    const opponent = final.view.opponent;

    if (you.chips <= 0) {
      console.log("\n  You're out of chips! Game over.");
      playAgain = false;
    } else if (opponent.chips <= 0) {
      console.log("\n  You busted the bot! Congratulations!");
      playAgain = false;
    } else {
      console.log(`\n  Your chips: $${you.chips}  |  Bot chips: $${opponent.chips}`);
      const answer = await prompt("\n  Play another hand? (y/n): ");
      playAgain = answer.toLowerCase().startsWith("y");
      config = following;
    }
  }

  console.log("\n  Thanks for playing!\n");
  input.close();
}

main().catch((error: unknown) => {
  input.close();
  if (error instanceof InputClosed) {
    console.log("\n\n  Input closed. Thanks for playing!\n");
    return;
  }
  console.error(error);
  process.exitCode = 1;
});

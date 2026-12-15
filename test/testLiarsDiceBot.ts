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

import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { mulberry32 } from "hypertoken-monorepo/engine";
import {
  createLiarsDiceBot, liarsDice, seatId, type LiarsDiceBot, type LiarsDiceBotStyle,
  type LiarsDiceGameState, type LiarsDiceMatch, type LiarsDiceMove, type LiarsDiceRoundReveal,
} from "../examples/liars-dice/index.js";

let passed = 0;
let failed = 0;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
    passed++;
    console.log(`✓ ${name}`);
  } catch (error) {
    failed++;
    console.error(`✗ ${name}`, error);
  }
}

function checkFrozen(value: unknown): void {
  if (value !== null && typeof value === "object") {
    const prototype = Array.isArray(value) ? Array.prototype : Object.prototype;
    assert(Object.getPrototypeOf(value) === prototype, "View contains a non-JSON object");
    assert(Object.getOwnPropertySymbols(value).length === 0, "View contains hidden object metadata");
    assert(Object.isFrozen(value), "Observation is mutable");
    for (const child of Object.values(value)) checkFrozen(child);
  }
}

function totalDice(state: LiarsDiceGameState): number {
  return state.diceByPlayer.reduce((sum, dice) => sum + dice.length, 0);
}

// Derive the public reveal independently from the full state just before a challenge.
function expectedReveal(state: LiarsDiceGameState): LiarsDiceRoundReveal {
  const { currentBid: bid, lastBidder: bidder, currentPlayer: challenger, roundNumber } = state;
  assert(bid && bidder !== null, "A challenge requires an existing bid");
  const diceByPlayer = state.diceByPlayer;
  const actualCount = diceByPlayer.flat().filter(die => die === bid.face || die === 1).length;
  const trueBid = actualCount >= bid.quantity;
  return {
    roundNumber, diceByPlayer, bid, bidder, challenger, actualCount,
    loser: trueBid ? challenger : bidder,
    reason: trueBid ? "bid-true" : "bid-false",
  };
}

function checkView(game: LiarsDiceMatch, playerIndex: number, state: LiarsDiceGameState,
                   lastReveal: LiarsDiceRoundReveal | null) {
  const observation = game.observe(seatId(playerIndex));
  const { view, legalMoves } = observation;
  checkFrozen(observation);
  strictEqual(legalMoves.length > 0, state.winner === null && playerIndex === state.currentPlayer);
  // Compare the whole shape, not just die values: different players can roll identical dice.
  deepStrictEqual(view, {
    playerIndex,
    myDice: state.diceByPlayer[playerIndex],
    players: state.diceByPlayer.map((dice, i) => ({ playerIndex: i, diceCount: dice.length, alive: dice.length > 0 })),
    currentBid: state.currentBid,
    lastBidder: state.lastBidder,
    currentPlayer: state.winner === null ? state.currentPlayer : null,
    roundNumber: state.roundNumber,
    totalDiceInPlay: totalDice(state),
    lastAction: state.lastAction,
    lastReveal,
    winner: state.winner,
  });
  return observation;
}

const challenge = { type: "liar" } as const;
const bid = (quantity: number, face: number): LiarsDiceMove => ({ type: "bid", payload: { quantity, face } });

function firstTrueBid(state: LiarsDiceGameState): LiarsDiceMove {
  const mine = state.diceByPlayer[state.currentPlayer];
  return bid(1, mine.find(die => die !== 1) ?? 2);
}

await test("Unlisted bids and out-of-turn challenges cannot change the match", async () => {
  const game = await liarsDice.create({}, { seed: 14, record: true });
  try {
    const opener = game.forPlayer(seatId(0));
    const initial = game.exportRecord();
    const illegal = { status: "rejected", code: "ILLEGAL_MOVE" };
    for (const move of [challenge, bid(0, 2), bid(1, 1), bid(1, 7), bid(11, 2), bid(1.5, 4)]) {
      deepStrictEqual(await opener.play(move), illegal);
    }
    deepStrictEqual(game.exportRecord(), initial);
    deepStrictEqual(await opener.play(bid(2, 4)), { status: "accepted" });
    const before = game.state;
    deepStrictEqual(await opener.play(challenge), illegal);
    const other = game.forPlayer(seatId(1));
    for (const move of [bid(1, 6), bid(2, 4), bid(2, 3)]) deepStrictEqual(await other.play(move), illegal);
    deepStrictEqual(game.state, before);
    strictEqual(game.exportRecord().decisions.length, 1);
  } finally {
    await game.close();
  }
});

await test("Challenges publish the old roll, reason and loser, not the reroll", async () => {
  const game = await liarsDice.create({ numPlayers: 3, startingDice: 2 }, { seed: 24 });
  try {
    await game.play(seatId(0), firstTrueBid(game.state));
    const first = game.state;
    checkView(game, 0, first, null);
    const firstReveal = expectedReveal(first);
    assert(firstReveal.reason === "bid-true" && firstReveal.loser === 1, "First bid should be true");
    await game.play(seatId(1), challenge);
    const second = game.state;
    const { view: revealed } = checkView(game, 0, second, firstReveal);
    assert(revealed.roundNumber === 2 && revealed.currentPlayer === 1, "Surviving loser should open the reroll");
    assert(firstReveal.diceByPlayer[1].length === 2 && revealed.players[1].diceCount === 1,
      "The reveal must include the lost die");

    const falseFace = second.diceByPlayer.flat().find(die => die !== 1) === 2 ? 3 : 2;
    await game.play(seatId(1), bid(totalDice(second), falseFace));
    const secondReveal = expectedReveal(game.state);
    assert(secondReveal.reason === "bid-false" && secondReveal.loser === 1, "Second bid should be false");
    checkView(game, 0, game.state, firstReveal);
    await game.play(seatId(2), challenge);
    checkView(game, 0, game.state, secondReveal);
    assert(revealed.lastReveal?.roundNumber === 1, "A later reveal must not rewrite existing views");
  } finally {
    await game.close();
  }
});

await test("Final challenge keeps its reveal but leaves no active turn", async () => {
  const game = await liarsDice.create({ startingDice: 1 }, { seed: 61 });
  try {
    await game.play(seatId(0), firstTrueBid(game.state));
    const reveal = expectedReveal(game.state);
    await game.play(seatId(1), challenge);
    const { view } = checkView(game, 1, game.state, reveal);
    assert(view.currentPlayer === null && view.winner === 0, "Expected a completed game won by P0");
    assert(view.myDice.length === 0 && view.lastReveal?.diceByPlayer[1].length === 1,
      "Final reveal should retain the eliminated player's final die");
  } finally {
    await game.close();
  }
});

await test("Bots count wilds, apply style-specific challenges, and replay seeded choices", async () => {
  const game = await liarsDice.create({}, { seed: 16 });
  const opening = game.observe(seatId(0));
  await game.close();
  const cautious = createLiarsDiceBot("cautious");
  const bold = createLiarsDiceBot("bold");
  const view = { ...opening.view, myDice: [5, 6], totalDiceInPlay: 4, currentBid: { quantity: 2, face: 5 } };
  const source = { ...opening, view, legalMoves: [challenge, bid(2, 6), bid(3, 6)] };
  // With two unknown dice and one matching die, this bid is true with probability 5/9.
  strictEqual(cautious(source, { next: mulberry32(33) }), 1, "Cautious bot shouldn't challenge at 5/9");
  strictEqual(bold(source, { next: mulberry32(33) }), 0, "Bold bot should challenge at 5/9");
  strictEqual(bold({ ...source, view: { ...view, myDice: [1, 5] } }, { next: mulberry32(33) }), 1);
  const first = { next: mulberry32(34) };
  const second = { next: mulberry32(34) };
  for (let i = 0; i < 20; i++) {
    const index = bold(opening, first);
    assert(opening.legalMoves[index], `Illegal choice ${index}`);
    strictEqual(index, bold(opening, second));
  }
});

type ChooseAction = (source: Parameters<LiarsDiceBot>[0]) => number;
const MAX_ACTIONS = 600;

function seededBot(style: LiarsDiceBotStyle, seed: number): ChooseAction {
  const choose = createLiarsDiceBot(style);
  const random = { next: mulberry32(seed) };
  return source => choose(source, random);
}

async function runGame(seed: number, bots: ChooseAction[]): Promise<{ winner: number; actions: number }> {
  const game = await liarsDice.create({ numPlayers: bots.length }, { seed });
  try {
    let state = game.state;
    let reveal: LiarsDiceRoundReveal | null = null;
    for (let step = 0; step <= MAX_ACTIONS; step++) {
      const observations = bots.map((_, seat) => checkView(game, seat, state, reveal));
      if (state.winner !== null) {
        assert(state.diceByPlayer.filter(dice => dice.length).length === 1 && state.diceByPlayer[state.winner].length,
          `Seed ${seed}: winner should be the only survivor`);
        return { winner: state.winner, actions: step };
      }
      if (step === MAX_ACTIONS) break;
      const seat = state.currentPlayer;
      const source = observations[seat];
      const move = source.legalMoves[bots[seat](source)];
      assert(move, `Seed ${seed} P${seat}: illegal choice`);
      const challenged = move.type === "liar";
      if (challenged) reveal = expectedReveal(state);
      await game.play(source.player, move);

      const next = game.state;
      strictEqual(totalDice(next), totalDice(state) - Number(challenged), `Seed ${seed}: incorrect dice total`);
      for (let player = 0; player < bots.length; player++) {
        const lostDie = challenged && reveal?.loser === player;
        strictEqual(next.diceByPlayer[player].length, state.diceByPlayer[player].length - Number(lostDie),
          `Seed ${seed}: wrong seat lost a die`);
      }
      state = next;
    }
    throw new Error(`Seed ${seed}: game did not finish in ${MAX_ACTIONS} actions`);
  } finally {
    await game.close();
  }
}

const styles: LiarsDiceBotStyle[] = ["cautious", "balanced", "bold"];
const GAMES_PER_PLAYER_COUNT = 60;
for (let numPlayers = 2; numPlayers <= 6; numPlayers++) {
  await test(`${GAMES_PER_PLAYER_COUNT} seeded ${numPlayers}-player mixed-style games finish with private rolls`, async () => {
    let longest = 0;
    for (let i = 0; i < GAMES_PER_PLAYER_COUNT; i++) {
      const seed = 0x1da00 + numPlayers * 1000 + i;
      const bots = Array.from({ length: numPlayers }, (_, seat) =>
        seededBot(styles[(i + seat) % styles.length], seed * 31 + seat));
      const { actions } = await runGame(seed, bots);
      longest = Math.max(longest, actions);
    }
    console.log(`  Longest game: ${longest}/${MAX_ACTIONS} actions`);
  });
}

await test("Balanced beats uniformly random legal play in 120 seeded head-to-head games", async () => {
  const games = 120;
  let wins = 0;
  for (let i = 0; i < games; i++) {
    const seed = 0x2da00 + i;
    const balanced = seededBot("balanced", seed * 17);
    const roll = mulberry32(seed * 31);
    const random: ChooseAction = ({ legalMoves }) => Math.floor(roll() * legalMoves.length);
    const balancedSeat = i % 2;
    const { winner } = await runGame(seed, balancedSeat === 0 ? [balanced, random] : [random, balanced]);
    if (winner === balancedSeat) wins++;
  }
  console.log(`  Balanced wins: ${wins}/${games}`);
  assert(wins > games / 2, "Balanced should win a majority");
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

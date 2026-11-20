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

import { deepStrictEqual } from "node:assert";
import { mulberry32 } from "../core/random.js";
import { Engine } from "../engine/Engine.js";
import {
  LIARS_DICE_ACTIONS, LIARS_DICE_RULES, buildPlayerView, createLiarsDiceBot, formatBidAction,
  parseLiarsDiceAction, LiarsDiceGame,
  type LiarsDiceBot, type LiarsDiceBotStyle, type LiarsDiceGameState, type LiarsDicePlayerView,
  type LiarsDiceRoundReveal,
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

function freezeJson<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    const prototype = Array.isArray(value) ? Array.prototype : Object.prototype;
    assert(Object.getPrototypeOf(value) === prototype, "View contains a non-JSON object");
    assert(Object.getOwnPropertySymbols(value).length === 0, "View contains hidden object metadata");
    for (const child of Object.values(value)) freezeJson(child);
    Object.freeze(value);
  }
  return value;
}

function totalDice(state: LiarsDiceGameState): number {
  return state.players.reduce((sum, player) => sum + player.diceCount, 0);
}

// Derive the public reveal independently from the full state just before a challenge.
function expectedReveal(state: LiarsDiceGameState): LiarsDiceRoundReveal {
  const { currentBid: bid, lastBidder: bidder, currentPlayer: challenger, roundNumber } = state;
  assert(bid && bidder !== null, "A challenge requires an existing bid");
  const diceByPlayer = state.players.map(({ dice }) => dice);
  const actualCount = diceByPlayer.flat().filter(die => die === bid.face || die === 1).length;
  const trueBid = actualCount >= bid.quantity;
  return {
    roundNumber, diceByPlayer, bid, bidder, challenger, actualCount,
    loser: trueBid ? challenger : bidder,
    reason: trueBid ? "bid-true" : "bid-false",
  };
}

function checkView(game: LiarsDiceGame, playerIndex: number, state: LiarsDiceGameState,
                   lastReveal: LiarsDiceRoundReveal | null): LiarsDicePlayerView {
  const view = freezeJson(buildPlayerView(game, playerIndex));
  // Compare the whole shape, not just die values: different players can roll identical dice.
  deepStrictEqual(view, {
    playerIndex,
    myDice: state.players[playerIndex].dice,
    players: state.players.map(({ diceCount, alive }, i) => ({ playerIndex: i, diceCount, alive })),
    currentBid: state.currentBid,
    lastBidder: state.lastBidder,
    currentPlayer: state.winner === null ? state.currentPlayer : null,
    roundNumber: state.roundNumber,
    totalDiceInPlay: totalDice(state),
    lastAction: state.lastAction,
    lastReveal,
    winner: state.winner,
  });
  return view;
}

async function play(game: LiarsDiceGame, action: string): Promise<void> {
  const result = await game.action(action);
  assert(result.success, `${action}: ${result.message}`);
}

function firstTrueBid(state: LiarsDiceGameState): string {
  const mine = state.players[state.currentPlayer].dice;
  return formatBidAction(1, mine.find(die => die !== 1) ?? 2);
}

await test("Action helpers match the engine and reject malformed bids", async () => {
  const game = new LiarsDiceGame(new Engine(), { seed: 14 });
  await game.ready;
  deepStrictEqual(LIARS_DICE_RULES, { minBidFace: 2, maxBidFace: 6, wildFace: 1 });
  deepStrictEqual(parseLiarsDiceAction(LIARS_DICE_ACTIONS.liar), { type: "liar" });
  for (const action of game.getValidActions(0)) {
    const bid = parseLiarsDiceAction(action);
    assert(bid?.type === "bid", `Expected a bid for ${action}`);
    assert(formatBidAction(bid.quantity, bid.face) === action, `Did not round-trip ${action}`);
  }
  for (const action of ["pass", "bid:0:2", "bid:1:1", "bid:1:7", "bid:2:3:4", "bid:01:2", "bid:1:2\n"]) {
    assert(parseLiarsDiceAction(action) === null, `Accepted ${JSON.stringify(action)}`);
  }
});

await test("Challenges publish the old roll, reason and loser, not the reroll; reset clears it", async () => {
  const game = new LiarsDiceGame(new Engine(), { numPlayers: 3, startingDice: 2, seed: 24 });
  await game.ready;
  await play(game, firstTrueBid(game.getState()));
  const first = game.getState();
  checkView(game, 0, first, null);
  const firstReveal = expectedReveal(first);
  assert(firstReveal.reason === "bid-true" && firstReveal.loser === 1, "First bid should be true");
  await play(game, LIARS_DICE_ACTIONS.liar);
  const second = game.getState();
  const revealed = checkView(game, 0, second, firstReveal);
  assert(revealed.roundNumber === 2 && revealed.currentPlayer === 1, "Surviving loser should open the reroll");
  assert(firstReveal.diceByPlayer[1].length === 2 && revealed.players[1].diceCount === 1,
    "The reveal must include the lost die");

  const falseFace = second.players.flatMap(player => player.dice).find(die => die !== 1) === 2 ? 3 : 2;
  await play(game, formatBidAction(totalDice(second), falseFace));
  const secondReveal = expectedReveal(game.getState());
  assert(secondReveal.reason === "bid-false" && secondReveal.loser === 1, "Second bid should be false");
  checkView(game, 0, game.getState(), firstReveal);
  await play(game, LIARS_DICE_ACTIONS.liar);
  checkView(game, 0, game.getState(), secondReveal);
  assert(revealed.lastReveal?.roundNumber === 1, "A later reveal must not rewrite existing views");

  await game.reset(24);
  checkView(game, 0, game.getState(), null);
});

await test("Final challenge keeps its reveal but leaves no active turn", async () => {
  const game = new LiarsDiceGame(new Engine(), { startingDice: 1, seed: 61 });
  await game.ready;
  await play(game, firstTrueBid(game.getState()));
  const reveal = expectedReveal(game.getState());
  await play(game, LIARS_DICE_ACTIONS.liar);
  const state = game.getState();
  const loserView = checkView(game, 1, state, reveal);
  assert(loserView.currentPlayer === null && loserView.winner === 0, "Expected a completed game won by P0");
  assert(loserView.myDice.length === 0 && loserView.lastReveal?.diceByPlayer[1].length === 1,
    "Final reveal should retain the eliminated player's final die");
});

await test("Bots count wilds, apply style-specific challenges, and replay seeded choices", async () => {
  const game = new LiarsDiceGame(new Engine(), { seed: 16 });
  await game.ready;
  const baseView = buildPlayerView(game, 0);
  const legal = freezeJson(["liar", "bid:2:6", "bid:3:6"]);
  const cautious = createLiarsDiceBot({ style: "cautious", seed: 33 });
  const bold = createLiarsDiceBot({ style: "bold", seed: 33 });
  const view = freezeJson({
    ...baseView, myDice: [5, 6], totalDiceInPlay: 4, currentBid: { quantity: 2, face: 5 },
  });
  // With two unknown dice and one matching die, this bid is true with probability 5/9.
  assert(cautious.chooseAction(view, legal) === "bid:2:6", "Cautious bot shouldn't challenge at 5/9");
  assert(bold.chooseAction(view, legal) === "liar", "Bold bot should challenge at 5/9");
  assert(bold.chooseAction({ ...view, myDice: [1, 5] }, legal) === "bid:2:6", "Wild one makes the bid true");

  const first = createLiarsDiceBot({ style: "bold", seed: 34 });
  const second = createLiarsDiceBot({ style: "bold", seed: 34 });
  const opening = freezeJson(game.getValidActions(0));
  freezeJson(baseView);
  for (let i = 0; i < 20; i++) {
    const action = first.chooseAction(baseView, opening);
    assert(opening.includes(action), `Illegal choice ${action}`);
    assert(action === second.chooseAction(baseView, opening), "Equal seeds should replay identical decisions");
  }
});

type ChooseAction = LiarsDiceBot["chooseAction"];
const MAX_ACTIONS = 600;

async function runGame(seed: number, bots: ChooseAction[]): Promise<{ winner: number; actions: number }> {
  const game = new LiarsDiceGame(new Engine(), { numPlayers: bots.length, seed });
  await game.ready;
  let state = game.getState();
  let reveal: LiarsDiceRoundReveal | null = null;
  for (let step = 0; step <= MAX_ACTIONS; step++) {
    const views = bots.map((_, seat) => checkView(game, seat, state, reveal));
    if (state.winner !== null) {
      assert(state.players.filter(player => player.alive).length === 1 && state.players[state.winner].alive,
        `Seed ${seed}: winner should be the only survivor`);
      return { winner: state.winner, actions: step };
    }
    if (step === MAX_ACTIONS) break;

    const seat = state.currentPlayer;
    const legal = freezeJson(game.getValidActions(seat));
    const action = bots[seat](views[seat], legal);
    assert(legal.includes(action), `Seed ${seed} P${seat}: illegal choice ${action}`);
    const challenged = action === LIARS_DICE_ACTIONS.liar;
    if (challenged) reveal = expectedReveal(state);
    await play(game, action);

    const next = game.getState();
    assert(totalDice(next) === totalDice(state) - Number(challenged),
      `Seed ${seed}: only a challenge should cost exactly one die (${action})`);
    for (let player = 0; player < bots.length; player++) {
      const after = next.players[player];
      const lostDie = challenged && reveal?.loser === player;
      assert(after.diceCount === state.players[player].diceCount - Number(lostDie),
        `Seed ${seed}: wrong seat lost a die (${action})`);
      assert(after.dice.length === after.diceCount && after.alive === (after.diceCount > 0),
        `Seed ${seed}: inconsistent dice count or alive flag`);
    }
    state = next;
  }
  throw new Error(`Seed ${seed}: game did not finish in ${MAX_ACTIONS} actions`);
}

const styles: LiarsDiceBotStyle[] = ["cautious", "balanced", "bold"];
const GAMES_PER_PLAYER_COUNT = 60;
for (let numPlayers = 2; numPlayers <= 6; numPlayers++) {
  await test(`${GAMES_PER_PLAYER_COUNT} seeded ${numPlayers}-player mixed-style games finish with private rolls`, async () => {
    let longest = 0;
    for (let i = 0; i < GAMES_PER_PLAYER_COUNT; i++) {
      const seed = 0x1da00 + numPlayers * 1000 + i;
      const bots = Array.from({ length: numPlayers }, (_, seat) =>
        createLiarsDiceBot({ style: styles[(i + seat) % styles.length], seed: seed * 31 + seat }).chooseAction);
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
    const balanced = createLiarsDiceBot({ seed: seed * 17 }).chooseAction;
    const roll = mulberry32(seed * 31);
    const random: ChooseAction = (_, legal) => legal[Math.floor(roll() * legal.length)];
    const balancedSeat = i % 2;
    const { winner } = await runGame(seed, balancedSeat === 0 ? [balanced, random] : [random, balanced]);
    if (winner === balancedSeat) wins++;
  }
  console.log(`  Balanced wins: ${wins}/${games}`);
  assert(wins > games / 2, "Balanced should win a majority");
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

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

import { mulberry32 } from "../core/random.js";
import type { Card } from "../examples/poker/HandEvaluator.js";
import { PokerAEC } from "../examples/poker/PokerAEC.js";
import {
  buildPlayerView, createPokerBot, POKER_ACTIONS, type PokerPlayerView,
} from "../examples/poker/PokerBot.js";
import { BASIC_ACTIONS as A, EXTENDED_ACTIONS as E, PokerGame } from "../examples/poker/PokerGame.js";
import { SelfPlayManager, type PolicyFunction } from "../examples/poker/SelfPlay.js";

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
    passed++;
    console.log(`✓ ${name}`);
  } catch (error) {
    failed++;
    console.error(`✗ ${name}:`, error);
  }
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function cardId({ rank, suit }: Card): string {
  return `${rank}:${suit}`;
}

/** Scan the entire serialized view for card IDs, wherever they are nested.
 * PokerGame identifies deck cards by rank/suit rather than an explicit ID. */
function serializedCardIds(value: unknown, ids: Set<string>): void {
  if (typeof value === "string") ids.add(value);
  if (typeof value !== "object" || value === null) return;
  const record = value as Record<string, unknown>;
  if (typeof record.rank === "string" && typeof record.suit === "string") {
    ids.add(cardId({ rank: record.rank, suit: record.suit }));
  }
  for (const entry of Object.values(record)) serializedCardIds(entry, ids);
}

function checkedView(game: PokerGame, playerName: string): PokerPlayerView {
  const state = game.getState();
  const view = buildPlayerView(game, playerName);
  const opponent = state.players.find(player => player.name !== playerName)!;
  const shown = state.phase === "complete" && state.players.every(player => !player.folded);
  const serialized = JSON.stringify(view);
  const ids = new Set<string>();
  serializedCardIds(JSON.parse(serialized), ids);
  assert(!/"(?:deck|rng|random|seed)"\s*:/.test(serialized), "deck or RNG data in view");
  assert(view.holeCards.length === 2, "own hole cards missing");
  assert(view.holeCards.map(cardId).join(",") === game.getPlayer(playerName)!.holeCards.map(cardId).join(","),
    "incorrect own hole cards");
  for (const card of opponent.holeCards) {
    assert(ids.has(cardId(card)) === shown, `incorrect visibility of ${cardId(card)} for ${state.phase}`);
  }
  assert(shown ? view.opponentHoleCards?.length === 2 : view.opponentHoleCards === null,
    "incorrect opponentHoleCards");
  if (view.currentPlayer !== playerName) assert(!view.validMask.some(Boolean), "out-of-turn actions enabled");
  return view;
}

function checkChips(game: PokerGame, total: number): void {
  const state = game.getState();
  const stacks = state.players.reduce((sum, player) => sum + player.chips, 0);
  const committed = state.players.reduce((sum, player) => sum + player.totalBetThisRound, 0);
  assert(committed === state.pot, "pot does not match player contributions");
  if (game.isComplete()) {
    const payouts = Object.values(state.payouts).reduce((sum, amount) => sum + amount, 0);
    assert(payouts === state.pot, "awards don't match displayed pot");
    assert(stacks === total, `terminal stacks ${stacks}, expected ${total}`);
  } else {
    assert(stacks + state.pot === total, `live chips ${stacks + state.pot}, expected ${total}`);
  }
}

function take(game: PokerGame, action: number): void {
  const view = checkedView(game, game.getCurrentPlayer().name);
  assert(game.getValidActions()[action] && view.validMask[action],
    `invalid action ${action} with mask ${view.validMask} on ${view.phase}`);
  game.action(action);
}

await test("view is detached JSON, covers both mask layouts, and hides a river fold", () => {
  const game = new PokerGame();
  const initial = buildPlayerView(game, "player_0");
  assert(initial.handNumber === 0 && initial.currentPlayer === null && !initial.validMask.some(Boolean),
    "view should start idle");
  game.reset(17);
  const view = checkedView(game, "player_1");
  assert(view.handNumber === 1 && view.dealer === "player_1" && view.smallBlindPlayer === view.dealer
    && view.bigBlindPlayer === "player_0" && view.smallBlind === 1 && view.bigBlind === 2,
  "incorrect hand number, button, or blinds");
  assert(view.toCall === 1 && view.minRaise === 2 && view.pot === 3, "incorrect betting context");
  assert(view.actions.map(action => action.kind).join() === "fold,check,call,raise,raise,allIn",
    "incorrect basic action layout");
  view.holeCards[0].rank = "edited";
  view.player.chips = 0;
  view.validMask.fill(false);
  assert(game.getCurrentPlayer().holeCards[0].rank !== "edited" && game.getCurrentPlayer().chips === 99,
    "editing a view changed the game");
  for (const action of [A.CALL, A.CHECK, A.CHECK, A.CHECK, A.CHECK, A.CHECK, A.FOLD]) take(game, action);
  const folded = checkedView(game, "player_1");
  assert(folded.communityCards.length === 5 && folded.winningHand === "fold", "expected fold on the river");
  assert(folded.opponentHoleCards === null && folded.currentPlayer === null, "river fold must not reveal");
  checkChips(game, 200);
  // The counter counts deals even if a consumer doesn't ask for a view each time.
  game.reset(18);
  assert(game.getValidActions()[A.FOLD], "fold should be legal on the unobserved deal");
  game.action(A.FOLD);
  checkChips(game, 200);
  game.reset(19);
  assert(buildPlayerView(game, "player_0").handNumber === 3, "did not count an unobserved deal");

  for (let index = E.RAISE_THIRD_POT; index <= E.RAISE_2X_POT; index++) {
    const extended = new PokerGame({ extendedActions: true });
    extended.reset(21);
    take(extended, E.RAISE_POT);
    take(extended, E.CALL);
    const option = checkedView(extended, extended.getCurrentPlayer().name);
    assert(option.actionMode === "extended" && option.actions.length === POKER_ACTIONS.extended.length,
      "incorrect extended action layout");
    const previousPot = option.pot;
    take(extended, index);
    assert(extended.getState().pot === previousPot + option.actions[index].amount,
      `incorrect payment for extended action ${index}`);
  }
});

await test("a shove waits for a fold or call; a short raise leaves the full-raise increment intact", () => {
  const game = new PokerGame();
  game.reset(31);
  take(game, A.ALL_IN);
  const response = checkedView(game, "player_0");
  assert(!game.isComplete() && response.phase === "preflop" && response.toCall === 98,
    "shove didn't give opponent a turn");
  assert(response.validMask.join() === "true,false,true,false,false,true", "incorrect shove response mask");
  take(game, A.FOLD);
  const result = checkedView(game, "player_0");
  assert(result.winner === "player_1" && result.payouts.player_1 === 4 && result.refunds.player_1 === 98,
    "fold to shove should award matched pot and refund uncalled bet");
  assert(result.communityCards.length === 0, "fold should not run out the board");
  checkChips(game, 200);

  const short = new PokerGame();
  short.getPlayer("player_1")!.chips = 3;
  short.reset(31);
  take(short, A.ALL_IN);
  const shortResponse = checkedView(short, "player_0");
  assert(shortResponse.toCall === 1 && shortResponse.minRaise === 2 && shortResponse.validMask[A.CALL],
    "partial raise should allow a call but not shrink the minimum raise");
  assert(!shortResponse.validMask.slice(3).some(Boolean), "cannot raise over an all-in opponent");
  take(short, A.CALL);
  assert(short.isComplete() && short.getState().communityCards.length === 5, "call should run out board");
  checkChips(short, 103);
});

await test("one-chip button posts all-in and automatically runs out the hand", () => {
  const game = new PokerGame({ startingChips: 3 });
  game.reset(42);
  take(game, A.CALL);
  take(game, A.CHECK);
  take(game, A.FOLD);
  assert(game.getPlayer("player_0")!.chips === 1, "expected one chip on next button");
  checkChips(game, 6);
  game.reset(43);
  const result = checkedView(game, "player_0");
  assert(result.phase === "complete" && result.dealer === "player_0" && result.handNumber === 2,
    "short blind should finish without waiting for an action");
  assert(result.player.allIn && result.communityCards.length === 5 && result.refunds.player_1 === 1,
    "short blind did not post, run out, and refund excess");
  checkChips(game, 6);

  const shortBigBlind = new PokerGame({ smallBlind: 5, bigBlind: 10 });
  shortBigBlind.getPlayer("player_0")!.chips = 7;
  shortBigBlind.reset(9);
  const response = checkedView(shortBigBlind, "player_1");
  assert(response.toCall === 2 && response.validMask[A.CALL], "call should match the actual partial blind");
  take(shortBigBlind, A.CALL);
  assert(shortBigBlind.isComplete() && shortBigBlind.getState().pot === 14, "incorrect short big blind payout");
  checkChips(shortBigBlind, 107);
});

await test("seed 59 showdown splits evenly; an odd chip goes left of the button", () => {
  const game = new PokerGame({ playerNames: ["You", "Bot"] });
  game.reset(59);
  take(game, A.ALL_IN);
  take(game, A.ALL_IN);
  const result = checkedView(game, "You");
  assert(result.isSplit && result.winners.join() === "You,Bot" && result.winner === null,
    "tie should expose both winners and no sole winner");
  assert(result.winningHand === "One Pair" && result.payouts.You === 100 && result.payouts.Bot === 100,
    "seed 59 should split the 200-chip pot by matching pairs");
  checkChips(game, 200);
  result.payouts.You = 0;
  result.winners.pop();
  assert(game.getState().payouts.You === 100 && game.getState().winners.length === 2,
    "editing result view changed game payouts");

  // Matched integer contributions in heads-up are even, so use a half-chip
  // blind fixture to put one odd chip in the pot without editing game internals.
  const odd = new PokerGame({ smallBlind: 0.5, bigBlind: 0.5 });
  odd.reset(59);
  for (let i = 0; i < 8; i++) take(odd, A.CHECK);
  const oddResult = checkedView(odd, "player_0");
  assert(oddResult.isSplit && oddResult.pot === 1 && oddResult.payouts[oddResult.bigBlindPlayer] === 1
    && oddResult.payouts[oddResult.smallBlindPlayer] === 0, "odd chip did not go to the big blind");
  checkChips(odd, 200);
});

await test("seed 0 short all-in call awards only the matched pot and refunds the excess", () => {
  const game = new PokerGame({ playerNames: ["You", "Bot"] });
  game.getPlayer("You")!.chips = 190;
  game.getPlayer("Bot")!.chips = 40;
  game.reset(0);
  take(game, A.CALL);
  take(game, A.ALL_IN);
  checkChips(game, 230);
  const response = checkedView(game, "Bot");
  assert(response.toCall === 188 && !response.validMask[A.CALL] && response.validMask[A.ALL_IN],
    "short caller should use the all-in action");
  take(game, A.ALL_IN);
  const result = checkedView(game, "You");
  assert(result.winner === "Bot" && result.pot === 80 && result.payouts.Bot === 80
    && result.payouts.You === 0 && result.refunds.You === 150 && result.refunds.Bot === 0,
  "incorrect outcome on unequal stacks");
  assert(result.player.chips === 150 && result.opponent.chips === 80, "incorrect final stacks");
  checkChips(game, 230);
});

await test("bot uses starting cards, draws, price, and reproducible style-specific bluffs", () => {
  const game = new PokerGame();
  game.reset(12);
  const view = buildPlayerView(game, game.getCurrentPlayer().name);
  const balanced = createPokerBot({ seed: 57 });
  assert(balanced.style === "balanced", "incorrect default style");
  const premium = [{ rank: "A", suit: "spades" }, { rank: "A", suit: "hearts" }];
  assert(balanced.chooseAction({ ...view, holeCards: premium }, view.validMask) === A.RAISE_POT,
    "pocket aces should raise for value");

  const callMask = [true, false, true, false, false, true];
  const turn: PokerPlayerView = {
    ...view, phase: "turn", toCall: 4, pot: 12,
    communityCards: [
      { rank: "K", suit: "hearts" }, { rank: "5", suit: "clubs" },
      { rank: "2", suit: "hearts" }, { rank: "J", suit: "spades" },
    ],
    holeCards: [{ rank: "A", suit: "hearts" }, { rank: "8", suit: "hearts" }],
  };
  assert(balanced.chooseAction(turn, callMask) === A.CALL, "should call a cheap bet with a flush draw");
  assert(balanced.chooseAction({ ...turn, toCall: 10 }, callMask) === A.FOLD, "should fold an expensive draw");
  const noDraw = { ...turn, holeCards: [turn.holeCards[0], { rank: "8", suit: "clubs" }] };
  assert(balanced.chooseAction(noDraw, callMask) === A.FOLD, "air should not call the same bet");

  const checkMask = [true, true, false, true, true, true];
  const bluffing = { ...noDraw, toCall: 0 };
  const bluffCounts = (["tight", "balanced", "loose"] as const).map(style => {
    const bot = createPokerBot({ style, seed: 3 });
    const replay = createPokerBot({ style, seed: 3 });
    let bluffs = 0;
    for (let i = 0; i < 150; i++) {
      const action = bot.chooseAction(bluffing, checkMask);
      assert(action === replay.chooseAction(bluffing, checkMask), "seeded bot sequence changed");
      if (action !== A.CHECK) bluffs++;
    }
    return bluffs;
  });
  assert(bluffCounts[0] > 0 && bluffCounts[0] < bluffCounts[1] && bluffCounts[1] < bluffCounts[2],
    `styles should bluff at visibly different rates: ${bluffCounts.join()}`);
  try {
    balanced.chooseAction(view, [false, false, false, false, false, false]);
    throw new Error("empty mask should throw");
  } catch (error) {
    assert(error instanceof RangeError, "expected a RangeError for an empty mask");
  }
});

type Policy = (view: PokerPlayerView, mask: boolean[]) => number;

function playSeededHand(game: PokerGame, seed: number, policies: Record<string, Policy>): PokerPlayerView {
  const initial = game.getState().players.map(player => ({ name: player.name, chips: player.chips }));
  const total = initial[0].chips + initial[1].chips;
  assert(initial.every(player => player.chips > 0), "do not rebuy in a conservation match");
  game.reset(seed);
  let actions = 0;
  while (!game.isComplete()) {
    assert(++actions <= 100, `seed ${seed} did not finish within 100 actions`);
    const actor = game.getCurrentPlayer();
    const view = checkedView(game, actor.name);
    checkedView(game, view.opponent.name);
    checkChips(game, total);
    const mask = game.getValidActions();
    assert(view.validMask.join() === mask.join(), "view action mask drifted from engine");
    const action = policies[actor.name](view, mask);
    assert(Number.isInteger(action) && mask[action], `seed ${seed} produced invalid action ${action}`);
    game.action(action);
  }
  checkChips(game, total);
  for (const start of initial) {
    const final = checkedView(game, start.name);
    assert(start.chips - final.player.committed + final.payouts[start.name] === final.player.chips,
      "settled stack does not agree with contributions and awards");
  }
  return buildPlayerView(game, initial[0].name);
}

await test("360 seeded bot-versus-bot hands finish legally with private cards and conserved chips", () => {
  const deckSeed = mulberry32(201);
  const styles = ["tight", "balanced", "loose"] as const;
  let hands = 0;
  let matches = 0;
  for (const extendedActions of [false, true]) {
    const limit = hands + 180;
    while (hands < limit) {
      const game = new PokerGame({ extendedActions });
      const first = createPokerBot({ style: styles[matches % 3], seed: 23 + matches });
      const second = createPokerBot({ style: styles[(matches + 1) % 3], seed: 77 + matches });
      const policies = { player_0: first.chooseAction, player_1: second.chooseAction };
      let matchHands = 0;
      while (hands < limit && matchHands < 20 && game.getState().players.every(player => player.chips > 0)) {
        const result = playSeededHand(game, deckSeed() * 2 ** 32 >>> 0, policies);
        assert(result.handNumber === ++matchHands, "incorrect successive hand count");
        hands++;
      }
      matches++;
    }
  }
  assert(hands === 360 && matches > 1, "self-play sample incomplete");
});

/** Seeded equivalent of the original card-blind basic-mode policy in play.ts. */
function oldPolicy(random: () => number): Policy {
  return (_view, mask) => {
    const roll = random();
    if (mask[A.CHECK]) {
      if (roll < 0.7) return A.CHECK;
      if (roll < 0.9 && mask[A.RAISE_HALF_POT]) return A.RAISE_HALF_POT;
      return mask[A.RAISE_POT] ? A.RAISE_POT : A.CHECK;
    }
    if (mask[A.CALL]) {
      if (roll < 0.6) return A.CALL;
      if (roll < 0.7 && mask[A.RAISE_HALF_POT]) return A.RAISE_HALF_POT;
      return roll < 0.9 ? A.CALL : A.FOLD;
    }
    return roll < 0.3 && mask[A.ALL_IN] ? A.ALL_IN : mask.findIndex(Boolean);
  };
}

await test("balanced bot beats the old policy in net chips over 600 seat-swapped hands", () => {
  const deckSeed = mulberry32(808);
  let net = 0;
  let wins = 0;
  let losses = 0;
  for (let i = 0; i < 300; i++) {
    const seed = deckSeed() * 2 ** 32 >>> 0;
    for (const playerNames of [["balanced", "old"], ["old", "balanced"]]) {
      const game = new PokerGame({ playerNames });
      const balanced = createPokerBot({ seed: 501 + i });
      playSeededHand(game, seed, { balanced: balanced.chooseAction, old: oldPolicy(mulberry32(401 + i)) });
      const delta = game.getPlayer("balanced")!.chips - 100;
      net += delta;
      if (delta > 0) wins++;
      if (delta < 0) losses++;
    }
  }
  assert(net > 0, `expected positive chip edge, got ${net} chips`);
  console.log(`  Balanced bot: +${net} chips, ${wins} wins, ${losses} losses, ${600 - wins - losses} ties`);
});

await test("split pot remains a tie in SelfPlay and yields zero base reward with shaping enabled", async () => {
  const shove: PolicyFunction = (_observation, mask) => mask[A.ALL_IN] ? A.ALL_IN : mask.findIndex(Boolean);
  const selfPlay = new SelfPlayManager({ seed: 58, handsPerMatch: 1 });
  const results = await selfPlay.runMatch(shove, shove);
  assert(results.ties === 1 && results.winner === null && results.player0Reward === 0 && results.player1Reward === 0,
    "split pot should be a zero-reward SelfPlay tie");

  const env = new PokerAEC({ rewardShaping: true });
  await env.reset(59);
  for (let i = 0; i < 2; i++) {
    assert(env.actionMask(env.agentSelection())[A.ALL_IN], "expected a legal shove or all-in call in AEC");
    await env.step(A.ALL_IN);
  }
  for (const playerName of env.possibleAgents) {
    assert(env.terminations()[playerName], "split hand did not terminate AEC episode");
    const reward = env.getShapedReward(playerName);
    assert(reward?.baseReward === 0 && Number.isFinite(reward.shapedReward), "unexpected split-pot reward");
  }
});

await test("AEC reports forced showdowns at reset without a step or duplicate reward", async () => {
  const env = new PokerAEC({ startingChips: 1, rewardShaping: true });
  for (const seed of [0, 59]) {
    await env.reset(seed);
    const rewards = env.rewards();
    assert(env.getPhase() === "complete" && env.getPotSize() === 2, "expected auto-showdown");
    assert(Object.values(rewards).map(Math.abs).every(reward => reward === (seed === 0 ? 1 : 0)),
      "expected a win and loss for seed 0 and a tie for seed 59");
    assert(Object.values(rewards).reduce((sum, amount) => sum + amount, 0) === 0,
      "auto-showdown rewards should be zero-sum");
    await env.step(A.FOLD); // Terminal no-op: do not clear or duplicate the rewards.
    for (const agent of env.possibleAgents) {
      const result = env.last(agent);
      assert(result.terminated && !result.truncated && !env.actionMask(agent).some(Boolean),
        "auto-showdown must terminate each agent on reset");
      assert(result.reward === rewards[agent] && result.reward === env.getChips(agent) - 1
        && result.info.winner === (result.reward > 0) && result.info.chips === env.getChips(agent),
      "incorrect terminal info or reward");
      assert(env.rewards()[agent] === result.reward && env.last(agent).reward === 0,
        "terminal reward should be published once");
      const shaped = env.getShapedReward(agent);
      assert(shaped?.baseReward === result.reward && shaped.shapedReward === result.reward,
        "auto-showdown should report an unshaped chip reward");
    }
  }
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

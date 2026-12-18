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

import { deepStrictEqual, ok as assert, strictEqual, throws } from "node:assert/strict";
import { mulberry32 } from "hypertoken-monorepo/engine";
import {
  BASIC_ACTIONS as A, EXTENDED_ACTIONS as E, POKER_ACTIONS, PokerAEC, SelfPlayManager,
  choosePokerAction, createPokerBot, nextPokerHand, poker, pokerActionId, pokerActionMask, pokerActionOptions, pokerMove,
  type Card, type PokerConfig, type PokerMatch, type PolicyFunction,
} from "../examples/poker/index.js";
import { pokerDuel09, pokerMatches09 } from "./fixtures/poker09.js";
import { finish, frameHash, test } from "./referenceGame.js";

type Seat = ReturnType<PokerMatch["observe"]>;
type Policy = (view: Seat["view"], mask: boolean[]) => number;

async function hand(seed: number, options: PokerConfig, run: (game: PokerMatch) => Promise<void> | void) {
  const game = await poker.create(options, { seed });
  try {
    await run(game);
    if (game.status().phase === "finished") return nextPokerHand(game.state);
  } finally {
    await game.close();
  }
}

function actor(game: PokerMatch) {
  const status = game.status();
  assert(status.phase === "playing", "expected a betting decision");
  return status.activePlayers[0];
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

function checkedView(game: PokerMatch, playerName: string) {
  const state = game.state;
  const observation = game.observe(playerName);
  const { view } = observation;
  const opponent = state.players.find(player => player.name !== playerName)!;
  const shown = state.phase === "complete" && state.players.every(player => !player.folded);
  const serialized = JSON.stringify(view);
  const ids = new Set<string>();
  serializedCardIds(JSON.parse(serialized), ids);
  assert(!/"(?:deck|rng|random|seed)"\s*:/.test(serialized), "deck or RNG data in view");
  assert(view.holeCards.length === 2, "own hole cards missing");
  assert(view.holeCards.map(cardId).join(",") === state.players.find(p => p.name === playerName)!.holeCards.map(cardId).join(","),
    "incorrect own hole cards");
  for (const card of opponent.holeCards) {
    assert(ids.has(cardId(card)) === shown, `incorrect visibility of ${cardId(card)} for ${state.phase}`);
  }
  assert(shown ? view.opponentHoleCards?.length === 2 : view.opponentHoleCards === null,
    "incorrect opponentHoleCards");
  const validMask = pokerActionMask(observation);
  if (view.currentPlayer !== playerName) assert(!validMask.some(Boolean), "out-of-turn actions enabled");
  deepStrictEqual(validMask.flatMap((yes, i) => yes ? [pokerMove(view.actionMode, i)] : []), observation.legalMoves);
  return { ...view, validMask, actions: pokerActionOptions(view) };
}

function checkChips(game: PokerMatch, total: number): void {
  const state = game.state;
  const stacks = state.players.reduce((sum, player) => sum + player.chips, 0);
  const committed = state.players.reduce((sum, player) => sum + player.totalBetThisRound, 0);
  assert(committed === state.pot, "pot does not match player contributions");
  if (game.status().phase === "finished") {
    const payouts = Object.values(state.payouts).reduce((sum, amount) => sum + amount, 0);
    assert(payouts === state.pot, "awards don't match displayed pot");
    assert(stacks === total, `terminal stacks ${stacks}, expected ${total}`);
  } else {
    assert(stacks + state.pot === total, `live chips ${stacks + state.pot}, expected ${total}`);
  }
}

async function take(game: PokerMatch, ...actions: number[]) {
  for (const action of actions) {
    const player = actor(game);
    const view = checkedView(game, player);
    assert(view.validMask[action], `invalid action ${action} with mask ${view.validMask} on ${view.phase}`);
    await game.play(player, pokerMove(view.actionMode, action));
  }
}

await test("view is frozen JSON, covers both mask layouts, and hides a river fold", async () => {
  const second = await hand(17, {}, async game => {
    const view = checkedView(game, "player_1");
    assert(view.handNumber === 1 && view.dealer === "player_1" && view.smallBlindPlayer === view.dealer
      && view.bigBlindPlayer === "player_0" && view.smallBlind === 1 && view.bigBlind === 2,
    "incorrect hand number, button, or blinds");
    assert(view.toCall === 1 && view.minRaise === 2 && view.pot === 3, "incorrect betting context");
    assert(view.actions.map(action => action.kind).join() === "fold,check,call,raise,raise,allIn",
      "incorrect basic action layout");
    assert(Object.isFrozen(view.holeCards[0]) && Object.isFrozen(view.player));
    view.validMask.fill(false);
    assert(game.state.players[1].chips === 99 && pokerActionMask(game.observe("player_1"))[A.CALL]);
    await take(game, A.CALL, A.CHECK, A.CHECK, A.CHECK, A.CHECK, A.CHECK, A.FOLD);
    const folded = checkedView(game, "player_1");
    assert(folded.communityCards.length === 5 && folded.winningHand === "fold", "expected fold on the river");
    assert(folded.opponentHoleCards === null && folded.currentPlayer === null, "river fold must not reveal");
    checkChips(game, 200);
  });
  assert(second);
  const third = await hand(18, second, async game => {
    await game.play("player_0", { type: "fold" });
    checkChips(game, 200);
  });
  assert(third);
  await hand(19, third, game => strictEqual(game.observe("player_0").view.handNumber, 3));

  for (let index = E.RAISE_THIRD_POT; index <= E.RAISE_2X_POT; index++) {
    await hand(21, { extendedActions: true }, async extended => {
      await take(extended, E.RAISE_POT, E.CALL);
      const option = checkedView(extended, actor(extended));
      assert(option.actionMode === "extended" && option.actions.length === POKER_ACTIONS.extended.length,
        "incorrect extended action layout");
      await take(extended, index);
      strictEqual(extended.state.pot, option.pot + option.actions[index].amount, `extended action ${index}`);
    });
  }
});

async function testHand(label: string, seed: number, options: PokerConfig, run: (game: PokerMatch) => Promise<void> | void) {
  await test(label, async () => { await hand(seed, options, run); });
}

await testHand("a shove waits for a fold or call", 31, {}, async game => {
  await take(game, A.ALL_IN);
  const response = checkedView(game, "player_0");
  assert(game.status().phase === "playing" && response.phase === "preflop" && response.toCall === 98,
    "shove didn't give opponent a turn");
  assert(response.validMask.join() === "true,false,true,false,false,true", "incorrect shove response mask");
  await take(game, A.FOLD);
  const result = checkedView(game, "player_0");
  assert(result.winner === "player_1" && result.payouts.player_1 === 4 && result.refunds.player_1 === 98,
    "fold to shove should award matched pot and refund uncalled bet");
  assert(result.communityCards.length === 0, "fold should not run out the board");
  checkChips(game, 200);
});

await testHand("a short raise leaves the full-raise increment intact", 31, { stacks: [100, 3] }, async short => {
  await take(short, A.ALL_IN);
  const shortResponse = checkedView(short, "player_0");
  assert(shortResponse.toCall === 1 && shortResponse.minRaise === 2 && shortResponse.validMask[A.CALL],
    "partial raise should allow a call but not shrink the minimum raise");
  assert(!shortResponse.validMask.slice(3).some(Boolean), "cannot raise over an all-in opponent");
  await take(short, A.CALL);
  assert(short.status().phase === "finished" && short.state.communityCards.length === 5, "call should run out board");
  checkChips(short, 103);
});

await test("one-chip button posts all-in and automatically runs out the hand", async () => {
  const next = await hand(42, { startingChips: 3 }, async game => {
    await take(game, A.CALL, A.CHECK, A.FOLD);
    strictEqual(game.state.players[0].chips, 1, "expected one chip on next button");
    checkChips(game, 6);
  });
  assert(next);
  await hand(43, next, game => {
    const result = checkedView(game, "player_0");
    assert(result.phase === "complete" && result.dealer === "player_0" && result.handNumber === 2,
      "short blind should finish without waiting for an action");
    assert(result.player.allIn && result.communityCards.length === 5 && result.refunds.player_1 === 1,
      "short blind did not post, run out, and refund excess");
    checkChips(game, 6);
  });
});

await testHand("partial big blind", 9, { smallBlind: 5, bigBlind: 10, stacks: [7, 100] }, async shortBigBlind => {
  const response = checkedView(shortBigBlind, "player_1");
  assert(response.toCall === 2 && response.validMask[A.CALL], "call should match the actual partial blind");
  await take(shortBigBlind, A.CALL);
  assert(shortBigBlind.status().phase === "finished" && shortBigBlind.state.pot === 14, "incorrect short big blind payout");
  checkChips(shortBigBlind, 107);
});

await testHand("seed 59 showdown splits evenly", 59, { playerNames: ["You", "Bot"] }, async game => {
  await take(game, A.ALL_IN, A.ALL_IN);
  const result = checkedView(game, "You");
  assert(result.isSplit && result.winners.join() === "You,Bot" && result.winner === null,
    "tie should expose both winners and no sole winner");
  deepStrictEqual(game.status(), { phase: "finished", winners: [] }, "a split is a draw in simulation");
  assert(result.winningHand === "One Pair" && result.payouts.You === 100 && result.payouts.Bot === 100,
    "seed 59 should split the 200-chip pot by matching pairs");
  checkChips(game, 200);
  assert(Object.isFrozen(result.payouts) && Object.isFrozen(result.winners));
  assert(game.state.payouts.You === 100 && game.state.winners.length === 2);
});

await testHand("an odd chip goes left of the button", 59, { smallBlind: 0.5, bigBlind: 0.5 }, async odd => {
  // Matched integer contributions in heads-up are even, so use a half-chip
  // blind fixture to put one odd chip in the pot without editing game internals.
  for (let i = 0; i < 8; i++) await take(odd, A.CHECK);
  const oddResult = checkedView(odd, "player_0");
  assert(oddResult.isSplit && oddResult.pot === 1 && oddResult.payouts[oddResult.bigBlindPlayer] === 1
    && oddResult.payouts[oddResult.smallBlindPlayer] === 0, "odd chip did not go to the big blind");
  checkChips(odd, 200);
});

await testHand("seed 0 short all-in call awards only the matched pot and refunds the excess", 0, {
  playerNames: ["You", "Bot"], stacks: [190, 40],
}, async game => {
  await take(game, A.CALL, A.ALL_IN);
  checkChips(game, 230);
  const response = checkedView(game, "Bot");
  assert(response.toCall === 188 && !response.validMask[A.CALL] && response.validMask[A.ALL_IN],
    "short caller should use the all-in action");
  await take(game, A.ALL_IN);
  const result = checkedView(game, "You");
  assert(result.winner === "Bot" && result.pot === 80 && result.payouts.Bot === 80
    && result.payouts.You === 0 && result.refunds.You === 150 && result.refunds.Bot === 0,
  "incorrect outcome on unequal stacks");
  assert(result.player.chips === 150 && result.opponent.chips === 80, "incorrect final stacks");
  checkChips(game, 230);
});

await testHand("bot uses starting cards, draws, price, and reproducible style-specific bluffs", 12, {}, game => {
  const seat = game.observe(actor(game));
  const { view } = seat;
  const stream = mulberry32(57);
  const balanced: Policy = (v, mask) => choosePokerAction("balanced", v, mask, stream);
  const chosen = createPokerBot()(seat, { next: mulberry32(57) });
  strictEqual(pokerActionId(view.actionMode, seat.legalMoves[chosen]),
    choosePokerAction("balanced", view, pokerActionMask(seat), mulberry32(57)));
  const premium = [{ rank: "A", suit: "spades" }, { rank: "A", suit: "hearts" }];
  assert(balanced({ ...view, holeCards: premium }, pokerActionMask(seat)) === A.RAISE_POT,
    "pocket aces should raise for value");

  const callMask = [true, false, true, false, false, true];
  const turn: Seat["view"] = {
    ...view, phase: "turn", toCall: 4, pot: 12,
    communityCards: [
      { rank: "K", suit: "hearts" }, { rank: "5", suit: "clubs" },
      { rank: "2", suit: "hearts" }, { rank: "J", suit: "spades" },
    ],
    holeCards: [{ rank: "A", suit: "hearts" }, { rank: "8", suit: "hearts" }],
  };
  assert(balanced(turn, callMask) === A.CALL, "should call a cheap bet with a flush draw");
  assert(balanced({ ...turn, toCall: 10 }, callMask) === A.FOLD, "should fold an expensive draw");
  const noDraw = { ...turn, holeCards: [turn.holeCards[0], { rank: "8", suit: "clubs" }] };
  assert(balanced(noDraw, callMask) === A.FOLD, "air should not call the same bet");

  const checkMask = [true, true, false, true, true, true];
  const bluffing = { ...noDraw, toCall: 0 };
  const bluffCounts = (["tight", "balanced", "loose"] as const).map(style => {
    const bot = mulberry32(3);
    const replay = mulberry32(3);
    let bluffs = 0;
    for (let i = 0; i < 150; i++) {
      const action = choosePokerAction(style, bluffing, checkMask, bot);
      strictEqual(action, choosePokerAction(style, bluffing, checkMask, replay), "seeded bot sequence changed");
      if (action !== A.CHECK) bluffs++;
    }
    return bluffs;
  });
  assert(bluffCounts[0] > 0 && bluffCounts[0] < bluffCounts[1] && bluffCounts[1] < bluffCounts[2],
    `styles should bluff at visibly different rates: ${bluffCounts.join()}`);
  throws(() => balanced(view, new Array(6).fill(false)), RangeError);
});

// Project just the fields captured by the independent 0.9 recorder.
function legacyView(view: ReturnType<typeof checkedView>) {
  const { startingChips, lastAction, actionsThisRound, validMask, actions, ...table } = view;
  return { ...table, mask: validMask, amounts: actions.map(action => action.amount) };
}

async function playSeededHand(options: PokerConfig, seed: number, policies: Record<string, Policy>, expected?: string) {
  const initial = options.stacks ?? [100, 100];
  const total = initial[0] + initial[1];
  assert(initial.every(chips => chips > 0), "do not rebuy in a conservation match");
  const game = await poker.create(options, { seed, record: true });
  try {
    const names = game.state.players.map(p => p.name);
    const steps = [];
    while (game.status().phase === "playing") {
      assert(steps.length < 100, `seed ${seed} did not finish within 100 actions`);
      const player = actor(game);
      const views = names.map(name => checkedView(game, name));
      checkChips(game, total);
      const view = views[names.indexOf(player)];
      const action = policies[player](view, view.validMask);
      assert(Number.isInteger(action) && view.validMask[action], `seed ${seed} produced invalid action ${action}`);
      steps.push([player, views.map(legacyView), action]);
      await game.play(player, pokerMove(view.actionMode, action));
    }
    checkChips(game, total);
    const final = names.map((name, i) => {
      const view = checkedView(game, name);
      strictEqual(initial[i] - view.player.committed + view.payouts[name], view.player.chips,
        "settled stack does not agree with contributions and awards");
      return legacyView(view);
    });
    if (expected) strictEqual(frameHash({ steps, final }), expected, `0.9 views, masks and decisions at seed ${seed}`);
    const replay = await poker.replay(JSON.parse(JSON.stringify(game.exportRecord())));
    try {
      deepStrictEqual(replay.state, game.state);
    } finally {
      await replay.close();
    }
    return nextPokerHand(game.state);
  } finally {
    await game.close();
  }
}

await test("360 recorded 0.9 bot hands match both seats' views and bets, conserve chips and replay", async () => {
  const deckSeed = mulberry32(201);
  const styles = ["tight", "balanced", "loose"] as const;
  const counts = { basic: 0, extended: 0 };
  for (const [index, { extendedActions, hands }] of pokerMatches09.entries()) {
    const streams = [mulberry32(23 + index), mulberry32(77 + index)];
    const policies: Record<string, Policy> = {
      player_0: (view, mask) => choosePokerAction(styles[index % 3], view, mask, streams[0]),
      player_1: (view, mask) => choosePokerAction(styles[(index + 1) % 3], view, mask, streams[1]),
    };
    let options: PokerConfig = { extendedActions };
    for (const [i, [seed, hash]] of hands.entries()) {
      strictEqual(seed, deckSeed() * 2 ** 32 >>> 0);
      options = await playSeededHand(options, seed, policies, hash);
      strictEqual(options.handNumber, i + 2, "incorrect successive hand count");
      counts[extendedActions ? "extended" : "basic"]++;
    }
  }
  deepStrictEqual(counts, { basic: 180, extended: 180 });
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

await test("balanced bot beats the old policy in net chips over 600 seat-swapped hands", async () => {
  const deckSeed = mulberry32(808);
  const results = [];
  let net = 0;
  let wins = 0;
  let losses = 0;
  for (let i = 0; i < 300; i++) {
    const seed = deckSeed() * 2 ** 32 >>> 0;
    for (const playerNames of [["balanced", "old"], ["old", "balanced"]]) {
      const random = mulberry32(501 + i);
      const next = await playSeededHand({ playerNames }, seed, {
        balanced: (view, mask) => choosePokerAction("balanced", view, mask, random),
        old: oldPolicy(mulberry32(401 + i)),
      });
      const delta = next.stacks![playerNames.indexOf("balanced")] - 100;
      results.push(delta);
      net += delta;
      if (delta > 0) wins++;
      if (delta < 0) losses++;
    }
  }
  deepStrictEqual({ net, hash: frameHash(results) }, pokerDuel09);
  console.log(`  Balanced bot: +${net} chips, ${wins} wins, ${losses} losses, ${600 - wins - losses} ties`);
});

await test("split pot remains a tie in SelfPlay and yields zero base reward with shaping enabled", async () => {
  const shove: PolicyFunction = (_observation, mask) => mask[A.ALL_IN] ? A.ALL_IN : mask.findIndex(Boolean);
  const selfPlay = new SelfPlayManager({ seed: 58, handsPerMatch: 1 });
  const results = await selfPlay.runMatch(shove, shove);
  assert(results.ties === 1 && results.winner === null && results.player0Reward === 0 && results.player1Reward === 0,
    "split pot should be a zero-reward SelfPlay tie");

  const env = new PokerAEC({ rewardShaping: true });
  try {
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
  } finally {
    await env.close();
  }
});

await test("AEC reports forced showdowns at reset without a step or duplicate reward", async () => {
  const env = new PokerAEC({ startingChips: 1, rewardShaping: true });
  try {
    for (const seed of [0, 59]) await checkForcedShowdown(seed);
  } finally {
    await env.close();
  }

  async function checkForcedShowdown(seed: number) {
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

finish();

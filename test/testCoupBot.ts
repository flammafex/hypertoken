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

import { deepStrictEqual, ok as assert, strictEqual } from "node:assert/strict";
import { mulberry32 } from "hypertoken-monorepo/engine";
import {
  coup, coupMoveName, createCoupBot, seatId, type CoupBotStyle, type CoupMatch, type CoupMove, type GamePhase,
} from "../examples/coup/index.js";
import { coupBots09 } from "./fixtures/coup09.js";
import { finish, frameHash, test } from "./referenceGame.js";

function checkFrozen(value: unknown): void {
  if (value && typeof value === "object") {
    assert(Object.getOwnPropertySymbols(value).length === 0, "Bot input carries hidden metadata");
    assert(Object.isFrozen(value), "Bot input is mutable");
    for (const child of Object.values(value)) checkFrozen(child);
  }
}

const observationFields = new Set([
  "myCards", "myCoins", "otherPlayers", "currentPlayer", "phase", "pendingAction", "pendingBlock",
  "mustLoseInfluence", "exchangeOptions", "winner", "lastAction", "recentClaims",
]);
const opponentFields = new Set(["playerIndex", "coins", "cardCount", "revealedCards", "alive"]);

function seatView(game: CoupMatch, player: number) {
  const source = game.observe(seatId(player));
  checkFrozen(source);
  const { view } = source;
  assert(Object.keys(view).every(key => observationFields.has(key)), "Unexpected observation field");
  assert(view.otherPlayers.every(p => p.playerIndex !== player && Object.keys(p).every(key => opponentFields.has(key))),
    "Unexpected opponent data");
  assert(view.exchangeOptions === null || (view.phase === "exchange" && view.currentPlayer === player),
    "Exchange options visible to the wrong seat");
  assert(view.recentClaims.length <= 30 && view.recentClaims.every(c =>
    Object.keys(c).every(key => key === "player" || key === "claimedRole")), "Unexpected claim data");
  return source;
}

const pass = { type: "pass" } as const;
const challenge = { type: "challenge" } as const;
const contessa = { type: "block", payload: { role: "contessa" } } as const;
const lose = (index: number): CoupMove => ({ type: "lose", payload: { index } });

async function play(game: CoupMatch, player: number, move: CoupMove) {
  await game.play(seatId(player), move);
  return game.observe(seatId(player)).view;
}

async function assassination(seed: number, check: (game: CoupMatch) => Promise<void>) {
  const game = await coup.create({ numPlayers: 3 }, { seed });
  try {
    for (let player = 0; player < 3; player++) await play(game, player, { type: "income" });
    await play(game, 0, { type: "assassinate", payload: { target: 1 } });
    await check(game);
  } finally {
    await game.close();
  }
}

async function assertAttackFinishes(game: CoupMatch) {
  const before = seatView(game, 1).view;
  assert(before.phase === "lose_influence" && before.mustLoseInfluence === 1, "Attack should require P1 to lose influence");
  assert(before.pendingAction === null && before.pendingBlock === null, "A resolved attack must not be replayable");
  const after = await play(game, 1, lose(0));
  assert(after.phase === "action" && after.currentPlayer === 1, "Attack loss must advance the turn");
  assert(after.myCards.filter(card => card.revealed).length === 1, "Attack must cost exactly one influence");
  return after.lastAction;
}

await test("Unchallenged, unblocked assassination does not return to the block phase", () => assassination(1, async game => {
  await play(game, 2, pass);
  await play(game, 1, pass);
  assert(await assertAttackFinishes(game) === "Player 1 loses assassin", "Unexpected resolution message");
}));

await test("A failed Assassin challenge resumes the block step, then ends the turn", () => assassination(7, async game => {
  const loss = await play(game, 2, challenge);
  assert(loss.phase === "lose_influence" && loss.mustLoseInfluence === 2 &&
    loss.pendingAction?.type === "assassinate", "Challenge loss should preserve the pending assassination");
  await play(game, 2, lose(0));
  const block = seatView(game, 1).view;
  assert(block.phase === "block" && block.pendingAction?.target === 1, "Assassination should still be blockable");
  await play(game, 1, pass);
  await assertAttackFinishes(game);
}));

await test("A successful Contessa challenge resumes the assassination exactly once", () => assassination(7, async game => {
  await play(game, 2, pass);
  await play(game, 1, contessa);
  await play(game, 0, challenge);
  const loss = seatView(game, 1).view;
  assert(loss.phase === "lose_influence" && loss.mustLoseInfluence === 1 &&
    loss.pendingAction?.type === "assassinate", "The bluffing blocker should lose influence before the attack resolves");
  const impact = await play(game, 1, lose(0));
  assert(impact.phase === "lose_influence" && impact.mustLoseInfluence === 1 &&
    impact.pendingAction === null && impact.pendingBlock === null, "Attack should proceed once after the challenge loss");
  const after = await play(game, 1, lose(1));
  assert(after.phase === "action" && after.currentPlayer === 2 && after.myCards.every(card => card.revealed),
    "Two distinct losses should eliminate P1 and advance to P2");
}));

await test("A defended Contessa block cancels the assassination", () => assassination(1, async game => {
  await play(game, 2, pass);
  await play(game, 1, contessa);
  await play(game, 0, challenge);
  await play(game, 0, lose(0));
  const after = seatView(game, 1).view;
  assert(after.phase === "action" && after.currentPlayer === 1 && after.myCards.every(card => !card.revealed),
    "A proven block must cancel the assassination");
}));

await test("A challenged Assassin bluff ends the action and still refunds coins", () => assassination(1, async game => {
  await play(game, 2, challenge);
  const after = await play(game, 0, lose(0));
  assert(after.phase === "action" && after.currentPlayer === 1 && after.myCoins === 3,
    "A disproven attack must end the turn and preserve the refund");
}));

await test("A coup spends 7 coins and ends after exactly one influence loss", async () => {
  const game = await coup.create({ numPlayers: 3 }, { seed: 1 });
  try {
    for (let turn = 0; turn < 5; turn++) {
      for (let player = 0; player < 3; player++) await play(game, player, { type: "income" });
    }
    await play(game, 0, { type: "coup", payload: { target: 1 } });
    await assertAttackFinishes(game);
    strictEqual(seatView(game, 0).view.myCoins, 0);
  } finally {
    await game.close();
  }
});

await test("The bot replays seeded decisions from a frozen observation with no public history", async () => {
  const game = await coup.create({}, { seed: 7 });
  try {
    const source = seatView(game, 0);
    deepStrictEqual(source.view.recentClaims, []);
    const choose = createCoupBot("bold");
    const first = { next: mulberry32(12) };
    const second = { next: mulberry32(12) };
    for (let i = 0; i < 20; i++) {
      const choice = choose(source, first);
      assert(source.legalMoves[choice], `Illegal choice ${choice}`);
      strictEqual(choice, choose(source, second));
    }
  } finally {
    await game.close();
  }
});

const styles: CoupBotStyle[] = ["cautious", "balanced", "bold"];
const phases = new Set<GamePhase>();
const GAMES_PER_PLAYER_COUNT = 40;
const MAX_TURNS = 150;
const MAX_ACTIONS = 600;

async function botGame(numPlayers: number, round: number) {
  const seed = 0xc0000 + numPlayers * 1000 + round;
  const game = await coup.create({ numPlayers }, { seed });
  try {
    const bots = Array.from({ length: numPlayers }, (_, i) => ({
      choose: createCoupBot(styles[(round + i) % styles.length]), random: { next: mulberry32(seed * 31 + i) },
      session: game.forPlayer(seatId(i)),
    }));
    const trace: [number, string][] = [];
    let turns = 0;
    for (let step = 0; step < MAX_ACTIONS; step++) {
      const { view, status } = game.observe(seatId(0));
      if (status.phase === "finished") {
        assert(view.winner !== null && view.phase === "complete", `Seed ${seed}: expected a winner`);
        const winner = seatView(game, view.winner).view;
        assert(winner.myCards.some(c => !c.revealed) && winner.otherPlayers.every(p => !p.alive),
          `Seed ${seed}: winner must be the last alive`);
        return [trace, view.winner];
      }
      if (view.phase === "action") turns++;
      assert(turns <= MAX_TURNS, `Seed ${seed}: exceeded ${MAX_TURNS} turns`);
      phases.add(view.phase);
      let chosen: { player: number; move: CoupMove } | undefined;
      // Ask eligible players clockwise. Submit a single pass only when nobody intervenes.
      for (let offset = 0; offset < numPlayers; offset++) {
        const player = (view.currentPlayer + offset) % numPlayers;
        if (!status.activePlayers.includes(seatId(player))) continue;
        const source = seatView(game, player);
        const { choose, random } = bots[player];
        const move = source.legalMoves[choose(source, random)];
        assert(move, `Seed ${seed}, ${view.phase}, P${player}: illegal choice`);
        if (move.type !== "pass") {
          chosen = { player, move };
          break;
        }
        chosen ??= { player, move };
      }
      assert(chosen, `Seed ${seed}, ${view.phase}: no eligible player`);
      trace.push([chosen.player, coupMoveName(chosen.move)]);
      deepStrictEqual(await bots[chosen.player].session.play(chosen.move), { status: "accepted" });
    }
    throw new Error(`Seed ${seed}: no winner within ${MAX_ACTIONS} actions`);
  } finally {
    await game.close();
  }
}

for (let numPlayers = 2; numPlayers <= 6; numPlayers++) {
  await test(`${GAMES_PER_PLAYER_COUNT} seeded ${numPlayers}-player bot games match 0.9 actions and winners`, async () => {
    const games = [];
    for (let round = 0; round < GAMES_PER_PLAYER_COUNT; round++) games.push(await botGame(numPlayers, round));
    strictEqual(frameHash(games), coupBots09[numPlayers - 2]);
  });
}

await test("Seeded bot games cover every decision phase", () => {
  for (const phase of ["action", "challenge", "block", "block_challenge", "lose_influence", "exchange"] as const) {
    assert(phases.has(phase), `Bot games never exercised ${phase}`);
  }
});

finish();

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

import { Engine } from "../engine/Engine.js";
import { createCoupBot } from "../examples/coup/CoupBot.js";
import type { CoupBotStyle, CoupPublicEvent } from "../examples/coup/CoupBot.js";
import { CoupGame } from "../examples/coup/CoupGame.js";

type Observation = ReturnType<CoupGame["getObservation"]>;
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

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    assert(Object.getOwnPropertySymbols(value).length === 0, "Bot input carries hidden metadata");
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

const observationFields = new Set([
  "myCards", "myCoins", "otherPlayers", "currentPlayer", "phase", "pendingAction", "pendingBlock",
  "mustLoseInfluence", "exchangeOptions", "winner", "lastAction",
]);
const opponentFields = new Set(["playerIndex", "coins", "cardCount", "revealedCards", "alive"]);

function seatView(game: CoupGame, player: number): Observation {
  // Match the UI: do not pass live Automerge objects, the game, or other seats' private views.
  const view: Observation = JSON.parse(JSON.stringify(game.getObservation(player)));
  assert(Object.keys(view).every(key => observationFields.has(key)), "Unexpected observation field");
  assert(view.otherPlayers.every(p => p.playerIndex !== player && Object.keys(p).every(key => opponentFields.has(key))),
    "Unexpected opponent data");
  assert(view.exchangeOptions === null || (view.phase === "exchange" && view.currentPlayer === player),
    "Exchange options visible to the wrong seat");
  return deepFreeze(view);
}

async function play(game: CoupGame, player: number, action: string): Promise<string> {
  const result = await game.action(player, action);
  assert(result.success, `P${player} ${action}: ${result.message}`);
  return result.message;
}

async function startAssassination(seed: number): Promise<CoupGame> {
  const game = new CoupGame(new Engine(), { numPlayers: 3, seed });
  await game.ready;
  for (let player = 0; player < 3; player++) await play(game, player, "income");
  await play(game, 0, "assassinate:1");
  return game;
}

async function assertAttackFinishes(game: CoupGame, choice = "lose:0"): Promise<string> {
  const before = game.getObservation(1);
  assert(before.phase === "lose_influence" && before.mustLoseInfluence === 1, "Attack should require P1 to lose influence");
  assert(before.pendingAction === null && before.pendingBlock === null, "A resolved attack must not be replayable");
  const message = await play(game, 1, choice);
  const after = game.getObservation(1);
  assert(after.phase === "action" && after.currentPlayer === 1, "Attack loss must advance the turn");
  assert(after.myCards.filter(card => card.revealed).length === 1, "Attack must cost exactly one influence");
  return message;
}

await test("Unchallenged, unblocked assassination does not return to the block phase", async () => {
  const game = await startAssassination(1);
  await play(game, 2, "pass");
  await play(game, 1, "pass");
  assert(await assertAttackFinishes(game) === "Player 1 loses assassin", "Unexpected resolution message");
});

await test("A failed Assassin challenge resumes the block step, then assassination ends the turn", async () => {
  const game = await startAssassination(7); // P0 actually holds the Assassin.
  await play(game, 2, "challenge");
  const loss = game.getObservation(2);
  assert(loss.phase === "lose_influence" && loss.mustLoseInfluence === 2 &&
    loss.pendingAction?.type === "assassinate", "Challenge loss should preserve the pending assassination");
  await play(game, 2, "lose:0");
  const block = game.getObservation(1);
  assert(block.phase === "block" && block.pendingAction?.target === 1, "Assassination should still be blockable");
  await play(game, 1, "pass");
  await assertAttackFinishes(game);
});

await test("A successful Contessa challenge resumes the assassination exactly once", async () => {
  const game = await startAssassination(7); // P1 does not hold Contessa.
  await play(game, 2, "pass");
  await play(game, 1, "block:contessa");
  await play(game, 0, "challenge");
  const loss = game.getObservation(1);
  assert(loss.phase === "lose_influence" && loss.mustLoseInfluence === 1 &&
    loss.pendingAction?.type === "assassinate", "The bluffing blocker should lose influence before the attack resolves");
  await play(game, 1, "lose:0");
  const impact = game.getObservation(1);
  assert(impact.phase === "lose_influence" && impact.mustLoseInfluence === 1 &&
    impact.pendingAction === null && impact.pendingBlock === null, "Attack should proceed once after the challenge loss");
  await play(game, 1, "lose:1");
  const after = game.getObservation(1);
  assert(after.phase === "action" && after.currentPlayer === 2 && after.myCards.every(card => card.revealed),
    "Two distinct losses should eliminate P1 and advance to P2");
});

await test("A defended Contessa block cancels the assassination", async () => {
  const game = await startAssassination(1); // P1 holds Contessa.
  await play(game, 2, "pass");
  await play(game, 1, "block:contessa");
  await play(game, 0, "challenge");
  await play(game, 0, "lose:0");
  const after = game.getObservation(1);
  assert(after.phase === "action" && after.currentPlayer === 1 && after.myCards.every(card => !card.revealed),
    "A proven block must cancel the assassination");
});

await test("A challenged Assassin bluff ends the action and still refunds coins", async () => {
  const game = await startAssassination(1); // P0 does not hold the Assassin.
  await play(game, 2, "challenge");
  await play(game, 0, "lose:0");
  const after = game.getObservation(0);
  assert(after.phase === "action" && after.currentPlayer === 1 && after.myCoins === 3,
    "A disproven attack must end the turn and preserve the refund");
});

await test("A coup spends 7 coins and ends after exactly one influence loss", async () => {
  const game = new CoupGame(new Engine(), { numPlayers: 3, seed: 1 });
  await game.ready;
  for (let turn = 0; turn < 5; turn++) {
    for (let player = 0; player < 3; player++) await play(game, player, "income");
  }
  await play(game, 0, "coup:1");
  await assertAttackFinishes(game);
  assert(game.getObservation(0).myCoins === 0, "Coup should cost 7 coins");
});

await test("The bot replays seeded decisions from a frozen observation with no public history", async () => {
  const game = new CoupGame(new Engine(), { numPlayers: 2, seed: 7 });
  await game.ready;
  const view = seatView(game, 0);
  const legal = deepFreeze(game.getValidActions(0));
  const log = deepFreeze<CoupPublicEvent[]>([]);
  const first = createCoupBot({ seed: 12, style: "bold" });
  const second = createCoupBot({ seed: 12, style: "bold" });
  for (let i = 0; i < 20; i++) {
    const action = first.chooseAction(view, legal, log, 0);
    assert(legal.includes(action), `Illegal action ${action}`);
    assert(action === second.chooseAction(view, legal, log, 0), "Equal seeds should repeat decisions");
  }
});

const styles: CoupBotStyle[] = ["cautious", "balanced", "bold"];
const phases = new Set<Observation["phase"]>();
const GAMES_PER_PLAYER_COUNT = 40;
const MAX_TURNS = 150;
const MAX_ACTIONS = 600;

for (let numPlayers = 2; numPlayers <= 6; numPlayers++) {
  await test(`${GAMES_PER_PLAYER_COUNT} seeded ${numPlayers}-player bot games end with a winner`, async () => {
    for (let round = 0; round < GAMES_PER_PLAYER_COUNT; round++) {
      const seed = 0xc0000 + numPlayers * 1000 + round;
      const game = new CoupGame(new Engine(), { numPlayers, seed });
      await game.ready;
      const bots = Array.from({ length: numPlayers }, (_, player) =>
        createCoupBot({ style: styles[(round + player) % styles.length], seed: seed * 31 + player }));
      const log: CoupPublicEvent[] = [];
      let turns = 0;
      let finished = false;

      for (let step = 0; step < MAX_ACTIONS; step++) {
        const view = game.getObservation(0);
        if (view.winner !== null) {
          const winner = game.getObservation(view.winner);
          assert(view.phase === "complete" && winner.myCards.some(card => !card.revealed) &&
            winner.otherPlayers.every(player => !player.alive), `Seed ${seed}: winner must be the last alive`);
          finished = true;
          break;
        }
        if (view.phase === "action") turns++;
        assert(turns <= MAX_TURNS, `Seed ${seed}: exceeded ${MAX_TURNS} turns`);
        phases.add(view.phase);
        const publicLog = deepFreeze(log.slice());
        let chosen: CoupPublicEvent | undefined;

        // Ask eligible players clockwise. Submit a single pass only when nobody intervenes.
        for (let offset = 0; offset < numPlayers; offset++) {
          const player = (view.currentPlayer + offset) % numPlayers;
          const legal = game.getValidActions(player);
          if (!legal.length) continue;
          const action = bots[player].chooseAction(seatView(game, player), deepFreeze(legal), publicLog, player);
          assert(legal.includes(action), `Seed ${seed}, ${view.phase}, P${player}: illegal choice ${action}`);
          if (action !== "pass") {
            chosen = { player, action };
            break;
          }
          chosen ??= { player, action };
        }

        assert(chosen, `Seed ${seed}, ${view.phase}: no eligible player`);
        await play(game, chosen.player, chosen.action);
        if (!chosen.action.startsWith("keep:") && !chosen.action.startsWith("lose:")) log.push(chosen);
      }

      assert(finished, `Seed ${seed}: no winner within ${MAX_ACTIONS} actions`);
    }
  });
}

await test("Seeded bot games cover every decision phase", () => {
  for (const phase of ["action", "challenge", "block", "block_challenge", "lose_influence", "exchange"] as const) {
    assert(phases.has(phase), `Bot games never exercised ${phase}`);
  }
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

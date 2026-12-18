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

import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict";
import { createHumanAdapter, simulateMatch, type SimulationAgent } from "hypertoken-monorepo";
import { mulberry32 } from "hypertoken-monorepo/engine";
import { MemoryAdapter } from "hypertoken-monorepo/storage";
import {
  cuttle, cuttleAction, seatId, type CuttleMoves, type CuttleView,
} from "../examples/cuttle/CuttleGame.js";
import { CuttleAEC } from "../examples/cuttle/CuttleAEC.js";
import { cuttle09 } from "./fixtures/cuttle09.js";
import { finish, frameHash, test } from "./referenceGame.js";

for (const variant of ["classic", "standard", "cutthroat", "team"] as const) {
  await test(`${variant}: archived deals, positions, ordered decisions and private cards`, async () => {
    for (const [seed, expected] of cuttle09[variant].entries()) {
      const next = mulberry32(seed + 100);
      const game = await cuttle.create({ variant }, { seed });
      try {
        const frames = [];
        for (let n = 0; n < 300; n++) {
          const { lastAction, variant: mode, handLimit, ...position } = game.state;
          const seats = position.players.map((_, i) => {
            const { view, legalMoves } = game.observe(seatId(i));
            const me = view.players[i];
            return [me.hand, me.points, me.goal, view.players.filter((_, j) => i !== j).map(o => [o.handSize, o.hand]),
              view.glassesTargetPlayer, view.sevenDrawnCard, view.sevenRevealedCards,
              legalMoves.map(m => cuttleAction(m, view.phase))];
          });
          // 0.9 used 1 - owner when a Nine removed the second Jack. For
          // owner 2 it temporarily credited seat -1. Verify the correction,
          // then compare the remaining data against the unmodified archive.
          if (variant === "team" && seed === 2 && (n === 7 || n === 8)) {
            const point = position.players[2].pointCards[0];
            strictEqual(point.controller, 1);
            strictEqual(seats[1][1], 9);
            point.controller = -1;
            seats[1][1] = 0;
          }
          frames.push([position, seats]);
          const status = game.status();
          if (status.phase === "finished") {
            const winner = position.winner;
            const expectedWinners = position.players.flatMap((_, i) => winner !== null &&
              (winner === i || (mode === "team" && winner % 2 === i % 2)) ? [seatId(i)] : []);
            deepStrictEqual(status.winners, expectedWinners);
            break;
          }
          const [actor] = status.activePlayers;
          const { legalMoves } = game.observe(actor);
          ok(legalMoves.some(m => m.type !== "peek"));
          await game.play(actor, legalMoves[Math.floor(next() * legalMoves.length)]);
        }
        strictEqual(frameHash(frames), expected, `${variant} seed ${seed}`);
      } finally { await game.close(); }
    }
  });

  await test(`${variant}: simulate and verify the complete decision record`, async () => {
    const game = await cuttle.create({ variant }, { seed: 42, record: true });
    try {
      const bot: SimulationAgent<CuttleView, CuttleMoves> = ({ legalMoves, player, status }, random) => {
        deepStrictEqual(status, { phase: "playing", activePlayers: [player] });
        return random.int(legalMoves.length);
      };
      const agents = Object.fromEntries(game.state.players.map((_, i) => [seatId(i), bot]));
      const result = await simulateMatch(game, { agents, maxDecisions: 300, agentSeed: 89 });
      strictEqual(result.status, "finished");
      const replay = await cuttle.replay(game.exportRecord());
      try { deepStrictEqual(replay.state, game.state); } finally { await replay.close(); }
    } finally { await game.close(); }
  });
}

await test("classic AEC: 0.9 features, masks, actor, rewards, infos and outcomes", async () => {
  const env = new CuttleAEC();
  try {
    for (const [seed, expected] of cuttle09.aec.entries()) {
      await env.reset(seed);
      const next = mulberry32(seed + 100);
      const frames = [];
      for (let n = 0; n < 300; n++) {
        const actor = env.agentSelection(), seats = env.possibleAgents;
        const before = seats.map(seat => [env.observe(seat), env.actionMask(seat)]);
        const mask = env.actionMask(actor).flatMap((enabled, i) => enabled ? [i] : []);
        const action = mask[Math.floor(next() * mask.length)];
        await env.step(action);
        const infos = seats.map(seat => {
          const { lastAction, ...info } = env.infos()[seat];
          if (info.phase === "resolve_seven") ok(!/\b[0-9JQKA]+[CDHS]\b/.test(lastAction));
          return info;
        });
        frames.push([actor, before, action, env.rewards(), env.terminations(), infos]);
        if (!env.agents.length) {
          frames.push(seats.map(seat => env.observe(seat)));
          break;
        }
      }
      strictEqual(frameHash(frames), expected, `AEC seed ${seed}`);
    }
  } finally { await env.close(); }
});

await test("a private Seven survives branching and storage; old menus and tampered records fail", async () => {
  const game = await cuttle.create({ variant: "standard" }, { seed: 42, record: true });
  try {
    const seat = createHumanAdapter(game.forPlayer("player_1"));
    const menu = seat.observe();
    const seven = menu.view.players[1].hand!.find(c => c.rank === "7")!;
    const choice = menu.choices.find(c => c.move.type === "oneoff" && c.move.payload.cardId === seven.id)!;
    strictEqual((await seat.play(menu.menuId, choice.index)).status, "accepted");
    await game.play("player_0", { type: "pass" });
    strictEqual((await seat.play(menu.menuId, choice.index)).status, "rejected");
    const cards = seat.observe().view.sevenRevealedCards!;
    strictEqual(cards.length, 2);
    strictEqual(game.observe("player_0").view.sevenRevealedCards, null);
    const branch = game.fork();
    const store = new MemoryAdapter();
    await game.persist(store, "seven");
    const resumed = await cuttle.resume(store, "seven");
    ok(resumed?.recording);
    try {
      const play = seat.observe().choices[0].move;
      for (const match of [branch, resumed]) {
        await match.play("player_1", play);
      }
      deepStrictEqual(branch.state, resumed.state);
      deepStrictEqual(branch.exportRecord(), resumed.exportRecord());
      const record = structuredClone(resumed.exportRecord());
      strictEqual(record.decisions.length, 3);
      await rejects(cuttle.replay({ ...record, seed: 1 }));
      deepStrictEqual(game.state.sevenRevealedCards, cards);
    } finally { await branch.close(); await resumed.close(); }
  } finally { await game.close(); }
});

finish();

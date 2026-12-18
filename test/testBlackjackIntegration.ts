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

import { deepStrictEqual, ok, rejects, strictEqual, throws } from "node:assert/strict";
import {
  createHumanAdapter, createMcpAdapter, createRLAdapter, GameReplayDivergenceError, simulateBatch,
} from "hypertoken-monorepo";
import { mulberry32 } from "hypertoken-monorepo/engine";
import { MemoryAdapter } from "hypertoken-monorepo/storage";
import {
  blackjack, BlackjackAEC, BlackjackEnv, blackjackRL, createBlackjackBot, nextBlackjackRound, rank, suit,
  sideBetCatalog, type BlackjackConfig, type BlackjackMatch, type SideBet,
} from "../examples/blackjack/index.js";
import { aec09, gym09, special09, specialSeeds, table09 } from "./fixtures/blackjack09.js";
import { finish, frameHash, test } from "./referenceGame.js";

const ada = { name: "Ada", bankroll: 1000, bet: 10 };
const bo = { name: "Bo", bankroll: 700, bet: 20 };
const accepted = { status: "accepted" };
const illegal = { status: "rejected", code: "ILLEGAL_MOVE" };

function sample(mask: boolean[], random: () => number) {
  const slots = mask.flatMap((legal, i) => legal ? [i] : []);
  ok(slots.length);
  return slots[Math.floor(random() * slots.length)];
}

async function history(expected: string[], run: (seed: number) => Promise<object>, seeds?: number[]) {
  for (const [block, digest] of expected.entries()) {
    const hashes = [];
    for (let i = block * 8; i < block * 8 + 8; i++) {
      hashes.push(frameHash(await run(seeds?.[i] ?? i)));
    }
    strictEqual(frameHash(hashes), digest, `historical episodes ${block * 8}–${block * 8 + 7}`);
  }
}

await test("0.9 terminal: 64 shuffled deals, natural timing, dealer draws and wallet settlement", async () => {
  await history(table09, async seed => {
    const match = await blackjack.create({ players: [{ ...ada, bet: 15 }], numDecks: seed < 48 ? 1 : 6 }, { seed });
    try {
      const immediate = match.status().phase === "finished";
      if (match.state.phase === "insurance") await match.play("Ada", { type: "decline" });
      if (match.state.phase === "play") await match.play("Ada", { type: "stand" });
      const { players: [p], dealer } = match.state;
      const card = (c: number) => `${rank(c)}-${suit(c)}`;
      return {
        player: p.hands[0].cards.map(card), dealer: dealer.map(card), immediate,
        result: p.hands[0].result, bankroll: p.bankroll,
      };
    } finally {
      await match.close();
    }
  });
});

for (const special of [false, true]) {
  await test(`0.9 Gym: ${special ? "16 split and insurance" : "80 sampled"} episodes, every policy frame`, async () => {
    const env = new BlackjackEnv({ numDecks: 1 });
    try {
      await history(special ? special09 : gym09, async seed => {
        const random = mulberry32(seed + 100);
        let obs = await env.reset(seed);
        const frames = [];
        let total = 0;
        for (let i = 0; i < 40; i++) {
          const mask = env.getActionMask();
          const action = special ? [5, 3, 2, 1].find(id => mask[id])! : sample(mask, random);
          const result = await env.step(action);
          frames.push({ obs, mask, action, result });
          total += result.reward;
          obs = result.observation;
          if (result.terminated) {
            strictEqual(total, Number(result.info?.bankroll) - 1000);
            return frames;
          }
        }
        throw new Error(`Gym seed ${seed} did not terminate`);
      }, special ? specialSeeds : undefined);
    } finally {
      await env.close();
    }
  });
}

await test("0.9 AEC: 80 American and European episodes, both seats and terminal frames", async () => {
  await history(aec09, async seed => {
    const env = new BlackjackAEC({ numDecks: 1, numAgents: 2, variant: seed < 48 ? "american" : "european" });
    try {
      await env.reset(seed);
      const random = mulberry32(seed + 100);
      const frames = [];
      const players = env.possibleAgents;
      for (let i = 0; i < 70; i++) {
        const actor = env.agentSelection();
        const obs = players.map(p => [env.observe(p), env.actionMask(p)]);
        const action = sample(env.actionMask(actor), random);
        await env.step(action);
        frames.push({ actor, obs, action, rewards: env.rewards(), done: env.terminations() });
        if (!env.agents.length) {
          frames.push(players.map(p => env.last(p)));
          return frames;
        }
      }
      throw new Error(`AEC seed ${seed} did not terminate`);
    } finally {
      await env.close();
    }
  });
});

// Deal hearts in the stated order. Use the ordinary host continuation so
// the entire scenario, including the forced cards, can be replayed.
function table(draws: string, options: BlackjackConfig = {}): BlackjackConfig {
  const shoe = [...draws].reverse().map(r => {
    const index = "A23456789TJQK".indexOf(r);
    ok(index >= 0);
    return String.fromCharCode(65 + index);
  }).join("");
  return { players: [ada], continuation: { round: 2, shoe, runningCount: 0 }, ...options };
}

async function round(config: BlackjackConfig, check: (match: BlackjackMatch) => void | Promise<void>) {
  const match = await blackjack.create(config, { seed: 72 });
  try {
    await check(match);
  } finally {
    await match.close();
  }
}

await test("Ten peeks, ace insurance and player naturals use the same windows in both dealing orders", async () => {
  for (const interleaved of [false, true]) {
    const deal = ([a, b, hole, up]: string) => table(interleaved ? a + hole + b + up : a + b + hole + up, { interleaved });
    await round(deal("97AT"), match => {
      strictEqual(match.state.phase, "finished");
      strictEqual(match.state.players[0].bankroll, 990);
    });
    await round(deal("AT23"), match => {
      strictEqual(match.state.phase, "finished");
      strictEqual(match.state.dealer.length, 2);
      strictEqual(match.state.players[0].bankroll, 1015);
    });
    await round(deal("ATTA"), async match => {
      const human = createHumanAdapter(match.forPlayer("Ada"));
      const menu = human.observe();
      deepStrictEqual(menu.choices.map(c => c.move.type), ["insurance", "decline"]);
      deepStrictEqual(menu.view.dealer.map(rank), ["A"]);
      deepStrictEqual(await match.forPlayer("Ada").play({ type: "stand" }), illegal);
      deepStrictEqual(await human.play(menu.menuId, 0), accepted);
      strictEqual(match.state.players[0].bankroll, 1010);
      strictEqual(match.state.players[0].hands[0].result, "push");
      deepStrictEqual(await human.play(menu.menuId, 0), { status: "rejected", code: "STALE_POSITION" });
    });
  }
});

await test("Two seats finish early surrender and insurance in order, before revealing any hole card", async () => {
  const config = { players: [ada, bo], allowEarlySurrender: true, allowLateSurrender: true };
  await round(table("9867TA", config), async match => {
    strictEqual(match.state.phase, "early");
    await match.play("Ada", { type: "surrender" });
    await match.play("Bo", { type: "decline" });
    strictEqual(match.state.phase, "insurance");
    deepStrictEqual(match.observe("Ada").legalMoves, []);
    await match.play("Bo", { type: "insurance" });
    strictEqual(match.state.phase, "finished");
    deepStrictEqual(match.state.players.map(p => p.bankroll), [995, 700]);
  });
  await round(table("976A", { allowLateSurrender: true }), async match => {
    await match.play("Ada", { type: "decline" });
    await match.play("Ada", { type: "surrender" });
    strictEqual(match.state.players[0].bankroll, 995);
    deepStrictEqual(match.observe("Ada").view.dealer.map(rank), ["A"]);
  });
  await round(table("97AT", { variant: "european" }), async match => {
    strictEqual(match.state.dealer.length, 1);
    ok(!match.observe("Ada").legalMoves.some(m => m.type === "insurance"));
    await match.play("Ada", { type: "stand" });
    deepStrictEqual(match.state.dealer.map(rank), ["A", "10"]);
    strictEqual(match.state.players[0].bankroll, 990);
  });
});

await test("Hole, shoe, host options and other wallets cannot be inferred from a seat's menu, count or RL frame", async () => {
  async function project(draws: string, bankroll: number) {
    const options = table(draws, {
      players: [ada, { ...bo, bankroll, sideBets: { luckyLadies: 5 } }], offeredSideBets: ["luckyLadies"],
    });
    const match = await blackjack.create({ ...options, ...{ secret: "private" } }, { seed: 10, record: true });
    try {
      const seat = match.forPlayer("Ada");
      const human = createHumanAdapter(seat).observe();
      const mcp = await createMcpAdapter(seat).callTool("game_observe");
      const rl = createRLAdapter(seat, blackjackRL()).observe();
      deepStrictEqual(mcp.structuredContent, human);
      deepStrictEqual(human.view.dealer.map(rank), ["6"]);
      strictEqual(human.view.me!.bankroll, 990);
      ok(!("shoe" in human.view) && !("secret" in human.view.rules));
      ok(!("bankroll" in human.view.players[1]) && !("sideBets" in human.view.players[1]));
      ok(Object.isFrozen(human.view.me!.hands[0].cards));
      strictEqual(match.observe("Bo").view.me!.bankroll, bankroll - 25);
      deepStrictEqual(await match.forPlayer("Bo").play({ type: "double" }), illegal);
      strictEqual(match.exportRecord().decisions.length, 0);
      return { human, mcp, rl };
    } finally {
      await match.close();
    }
  }
  deepStrictEqual(await project("9Q7QT635", 700), await project("9Q7Q264J", 200));
});

await test("A live policy pays the opening wager once, regardless of waiting frames or skipped reads", async () => {
  const players = [ada, bo, { name: "Cy", bankroll: 100, bet: 0 }];
  await round(table("9867T75", { players }), async match => {
    const seat = match.forPlayer("Bo");
    const frequent = createRLAdapter(seat, blackjackRL());
    const sparse = createRLAdapter(seat, blackjackRL(), { fromStart: true });
    const sittingOut = (["gym", "aec"] as const).map(mode =>
      createRLAdapter(match.forPlayer("Cy"), blackjackRL(mode)));
    for (const policy of sittingOut) {
      const frame = policy.observe();
      ok(!frame.terminated && !frame.actionMask.some(Boolean));
      strictEqual(frame.reward, 0);
    }
    strictEqual(frequent.observe().reward, 0);
    await match.play("Ada", { type: "stand" });
    const first = frequent.observe();
    strictEqual(first.reward, 0);
    deepStrictEqual(await frequent.play(first.menuId, 0), accepted); // hit to 20
    const hit = frequent.observe();
    strictEqual(hit.reward, -20);
    strictEqual(sparse.observe().reward, hit.reward);
    deepStrictEqual(await frequent.play(hit.menuId, 1), accepted);
    const end = frequent.observe();
    strictEqual(end.reward, 40);
    strictEqual(sparse.observe().reward, end.reward);
    strictEqual(hit.reward + end.reward, match.state.players[1].bankroll - bo.bankroll);
    for (const policy of sittingOut) {
      const frame = policy.observe();
      ok(frame.terminated && !frame.actionMask.some(Boolean));
      strictEqual(frame.reward, 0);
      strictEqual(frame.info.bankroll, 100);
    }
  });
  await round(table("AT24"), match => {
    const seat = match.forPlayer("Ada");
    strictEqual(createRLAdapter(seat, blackjackRL(), { fromStart: true }).observe().reward, 15);
    strictEqual(createRLAdapter(seat, blackjackRL()).observe().reward, 0);
  });
});

await test("Split actions, draws, double and settlement survive branching, persistence, compaction and verified replay", async () => {
  const match = await blackjack.create(table("88T7325T"), { seed: 17, record: true });
  const copies: BlackjackMatch[] = [];
  try {
    throws(() => nextBlackjackRound(match.state), /Finish the round/);
    await match.play("Ada", { type: "split" });
    await match.play("Ada", { type: "hit" });
    strictEqual(match.state.players[0].current, 0);
    strictEqual(match.state.players[0].bankroll, 980);
    const prefix = match.exportRecord();
    const storage = new MemoryAdapter();
    await match.persist(storage);
    const resumed = await blackjack.resume(storage);
    ok(resumed);
    copies.push(resumed, match.fork(), blackjack.restore(match.snapshot()), await blackjack.replay(prefix));
    resumed.compact();
    for (const game of [match, ...copies]) {
      ok(game.recording);
      deepStrictEqual(game.exportRecord(), prefix);
      await game.play("Ada", { type: "stand" });
      strictEqual(game.state.players[0].current, 1);
      await game.play("Ada", { type: "double" });
      const [p] = game.state.players;
      deepStrictEqual(p.hands.map(h => [h.bet, h.returned, h.result]), [[10, 0, "dealer"], [20, 40, "agent"]]);
      strictEqual(p.bankroll, 1010);
      strictEqual(game.exportRecord().decisions.length, 4);
      deepStrictEqual(game.exportRecord(), match.exportRecord());
    }
    const record = match.exportRecord();
    const replay = await blackjack.replay(record);
    copies.push(replay);
    deepStrictEqual(replay.state, match.state);
    const corrupt = JSON.parse(JSON.stringify(record));
    corrupt.decisions[1].move.type = "stand";
    await rejects(blackjack.replay(corrupt), e =>
      e instanceof GameReplayDivergenceError && e.decisionIndex === 1 && e.component === "position");
  } finally {
    await Promise.all([match, ...copies].map(game => game.close()));
  }
});

await test("Split aces receive one card, can re-split only with funds, and pay ordinary 21", async () => {
  await round(table("AAT7ATT9"), async match => {
    await match.play("Ada", { type: "split" });
    deepStrictEqual(match.observe("Ada").legalMoves.map(m => m.type), ["stand", "split"]);
    await match.play("Ada", { type: "split" });
    deepStrictEqual(match.state.players[0].hands.map(h => h.returned), [20, 20, 20]);
    strictEqual(match.state.players[0].bankroll, 1030);
  });
  for (const options of [{ resplitAces: false }, { players: [{ ...ada, bankroll: 20 }] }]) {
    await round(table("AAT7AT", options), async match => {
      await match.play("Ada", { type: "split" });
      strictEqual(match.state.phase, "finished");
      deepStrictEqual(match.state.players[0].hands.map(h => h.returned), [0, 20]);
    });
  }
});

await test("Validate table, offers, combined wagers, Buster cap, players and shoe multiplicity at setup", async () => {
  const invalid = async (config: BlackjackConfig) => rejects(blackjack.create(config, { seed: 1 }));
  await round({}, match => {
    const rules = match.observe("Player").view.rules;
    deepStrictEqual(rules.offeredSideBets, []);
    ok(Object.isFrozen(rules) && Object.isFrozen(rules.offeredSideBets));
  });
  for (const id of Object.keys(sideBetCatalog) as SideBet[]) {
    for (const stake of [4, sideBetCatalog[id].max + 1, NaN, "5" as unknown as number]) {
      await invalid({ offeredSideBets: [id], players: [{ ...ada, bet: 100, sideBets: { [id]: stake } }] });
    }
  }
  for (const config of [
    { numDecks: 0 }, { maxHands: 5 }, { minBet: 20, maxBet: 10 }, { players: [ada, ada] },
    { players: [{ ...ada, name: "Dealer" }] }, { players: [{ ...ada, bet: 0 }] },
    { players: [{ ...ada, bet: 1 }] }, { players: [{ ...ada, bet: 501 }] }, { players: [{ ...ada, bet: 5.1 }] },
    { players: [{ ...ada, sideBets: { perfectPairs: 5 } }] },
    { offeredSideBets: ["busterBlackjack"], players: [{ ...ada, sideBets: { busterBlackjack: 15 } }] },
    { offeredSideBets: ["royalMatch"], players: [{ ...ada, bankroll: 12, sideBets: { royalMatch: 5 } }] },
    { offeredSideBets: ["luckyLadies", "luckyLadies"] }, { offeredSideBets: ["unknown"] },
    { offeredSideBets: "perfectPairs" }, { burn: "no" }, { variant: "other" },
    ...["A", "AAAA", "A2BC"].map(shoe => ({ numDecks: 1, continuation: { round: 2, shoe, runningCount: 0 } })),
    { continuation: { round: 2, shoe: "", runningCount: "0" } },
  ]) await invalid(config as BlackjackConfig);
});

await test("Initial side wagers settle once, dealer bonuses wait, and Buster completes even after a bust", async () => {
  const offers = Object.keys(sideBetCatalog) as SideBet[];
  const players = [{ ...ada, sideBets: Object.fromEntries(offers.map(id => [id, 5])) }];
  await round(table("77T77T", { offeredSideBets: offers, players }), async match => {
    const before = match.observe("Ada").view.me!;
    deepStrictEqual(before.sideResults.perfectPairs, {
      stake: 5, outcomeId: "perfect", won: true, multiplier: 30, totalReturn: 155, settlementPhase: "initial-deal",
    });
    strictEqual(before.sideResults.twentyOnePlus3!.totalReturn, 505);
    strictEqual(before.sideResults.royalMatch!.totalReturn, 17.5);
    strictEqual(before.sideResults.superSevens!.totalReturn, 25005);
    strictEqual(before.sideResults.luckyLadies, undefined);
    strictEqual(before.sideResults.busterBlackjack, undefined);
    await match.play("Ada", { type: "stand" });
    const [p] = match.state.players;
    strictEqual(p.bankroll, 960 + 155 + 505 + 17.5 + 25005);
    const next = nextBlackjackRound(match.state);
    deepStrictEqual(next.offeredSideBets, offers);
    deepStrictEqual(next.players, [{ ...ada, bankroll: p.bankroll }]);
  });
  await round(table("QQAT", { offeredSideBets: offers, players }), match => {
    strictEqual(match.state.players[0].sideResults.luckyLadies!.totalReturn, 5005);
  });
  for (const interleaved of [false, true]) {
    await round(table(interleaved ? "9T76TT" : "97T6TT", {
      players: [{ ...ada, sideBets: { busterBlackjack: 5 } }], offeredSideBets: offers, interleaved,
    }), async match => {
      await match.play("Ada", { type: "hit" });
      strictEqual(match.state.players[0].hands[0].result, "dealer");
      strictEqual(match.state.players[0].sideResults.busterBlackjack!.totalReturn, 15);
      strictEqual(match.state.players[0].bankroll, 1000);
    });
  }
});

await test("Continuation carries wallets, count and draw order, never the raised stake; short shoes reset", async () => {
  const config = table("56T79234567", { numDecks: 2, players: [ada, { ...bo, bet: 0 }] });
  config.continuation!.shoe = "abcdefghijklmnopqrstuvwxyz" + config.continuation!.shoe;
  await round(config, async match => {
    deepStrictEqual(match.observe("Bo").legalMoves, []);
    await match.play("Ada", { type: "double" });
    const next = nextBlackjackRound(match.state);
    deepStrictEqual(next.players, [{ ...ada, bankroll: 1020 }, { ...bo, bet: 0 }]);
    strictEqual(next.continuation!.shoe, match.state.shoe);
    strictEqual(next.continuation!.runningCount, 1);
    throws(() => nextBlackjackRound(match.state, [{ bet: 5 }]), /one wager/);
    await round(nextBlackjackRound(match.state, [{ bet: 25 }, { bet: 5 }]), game => {
      strictEqual(game.state.round, 3);
      deepStrictEqual(game.state.players.map(p => p.initial.map(rank)), [["2", "4"], ["3", "5"]]);
      deepStrictEqual(game.state.players.map(p => p.bankroll), [995, 695]);
      strictEqual(game.observe("Ada").view.runningCount, 5);
    });
  });
  const match = await blackjack.create(table("23A5", { numDecks: 1, burn: true }), { seed: 1, record: true });
  try {
    await match.play("Ada", { type: "hit" });
    const [p] = match.state.players;
    strictEqual(match.state.shoe.length, 50);
    strictEqual(rank(p.hands[0].cards[2]), "A");
    strictEqual(match.observe("Ada").view.runningCount, -1);
    await match.play("Ada", { type: "stand" });
    const replay = await blackjack.replay(match.exportRecord());
    try { deepStrictEqual(replay.state, match.state); } finally { await replay.close(); }
  } finally { await match.close(); }
  await round(table("AT24"), match => {
    deepStrictEqual(nextBlackjackRound(match.state).continuation, { round: 3, shoe: "", runningCount: 0 });
  });
});

await test("Seeded six-seat bots finish using only their menus; recorded simulations agree with replay", async () => {
  const players = Array.from({ length: 6 }, (_, i) => ({ ...ada, name: `Seat ${i}` }));
  const agents = Object.fromEntries(players.map(p => [p.name, createBlackjackBot("table")]));
  const batch = () => simulateBatch(blackjack, {
    players, numDecks: 1, interleaved: true, allowEarlySurrender: true, allowLateSurrender: true,
  }, { seed: 127, count: 8, maxDecisions: 100, record: true, createAgents: () => agents });
  const report = await batch();
  deepStrictEqual(await batch(), report);
  for (const entry of report.cases) {
    strictEqual(entry.result.status, "finished");
    const replay = await blackjack.replay(entry.record);
    try {
      const status = replay.status();
      ok(status.phase === "finished");
      deepStrictEqual(entry.result, { status: "finished", winners: status.winners, decisionCount: entry.record!.decisions.length });
    } finally { await replay.close(); }
  }
});

finish();

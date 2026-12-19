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

// Runs beside the guide's compiled definition, against the installed package.
import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { createHumanAdapter, createMcpAdapter, createRLAdapter, simulateMatch } from "hypertoken-monorepo";
import { beacon } from "./beacon.js";

let cases = 0;
for (let seed = 0; seed < 8; seed++) {
  for (const hint of [0, 1]) for (const choice of [0, 1]) {
    let expected;
    for (const backend of ["document", "memory"]) {
      const create = () => beacon.create(undefined, { seed, backend, record: true });
      const match = await create();
      const sender = createHumanAdapter(match.forPlayer("sender"));
      const receiver = match.forPlayer("receiver");
      deepStrictEqual(receiver.observe().status, { phase: "playing", activePlayers: [] });
      deepStrictEqual(receiver.observe().view, { secret: null, candidates: [] });
      const menu = sender.observe();
      strictEqual((await sender.play(menu.menuId, hint)).status, "accepted");
      const secret = menu.view.secret;
      const candidates = [secret, secret ^ (2 - hint)].sort();
      const tools = createMcpAdapter(receiver);
      const seen = (await tools.callTool("game_observe")).structuredContent;
      deepStrictEqual(seen.view, { secret: null, candidates });
      const policy = createRLAdapter(receiver, {
        observationSize: 2, actionCount: 4, encode: ({ view }) => view.candidates,
        actionId: move => move.payload,
      });
      const frame = policy.observe();
      deepStrictEqual(frame.actionMask, [0, 1, 2, 3].map(n => candidates.includes(n)));
      if (seed % 2) {
        const reply = await tools.callTool("game_play", { menuId: seen.menuId, index: choice });
        strictEqual(reply.structuredContent.status, "accepted");
      } else {
        strictEqual((await policy.play(frame.menuId, candidates[choice])).status, "accepted");
      }
      const winners = secret === candidates[choice] ? ["sender", "receiver"] : [];
      deepStrictEqual(match.status(), { phase: "finished", winners });
      const record = match.exportRecord();
      deepStrictEqual(record.decisions.map(d => d.appliedRules), [[], ["score"]]);
      expected ??= record;
      deepStrictEqual(record, expected);
      const sim = await create();
      const result = await simulateMatch(sim, {
        maxDecisions: 2, agents: { sender: () => hint, receiver: () => choice },
      });
      deepStrictEqual(result, { status: "finished", decisionCount: 2, winners });
      deepStrictEqual(sim.exportRecord(), expected);
      const replay = await beacon.replay(record);
      deepStrictEqual(replay.state, match.state);
      await Promise.all([match.close(), sim.close(), replay.close()]);
      cases++;
    }
  }
}
console.log(`${cases} Beacon cases passed`);

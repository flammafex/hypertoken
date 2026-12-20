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

import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

async function playMcpSeat(work) {
  const client = new Client({ name: "guide-test", version: "1.0.0" });
  async function call(name, args = {}) {
    const reply = await client.callTool({ name, arguments: args });
    strictEqual(reply.isError, false, `${name} failed: ${JSON.stringify(reply.content)}`);
    return reply.structuredContent;
  }
  try {
    await client.connect(new StdioClientTransport({
      command: process.execPath, args: ["out/server.js"], cwd: work,
    }));
    const menu = await call("game_observe");
    deepStrictEqual(menu.view, { hand: [3, 6], bid: null });
    deepStrictEqual(menu.choices.map(choice => choice.label), ["Bid 3", "Bid 6"]);
    deepStrictEqual(await call("game_play", { menuId: menu.menuId, index: 0 }), { status: "accepted" });
    const after = await call("game_observe");
    deepStrictEqual(after.status, { phase: "finished", winners: ["Bo"] });
    deepStrictEqual(after.choices, []);
  } finally {
    await client.close();
  }
}

async function playCuttleMcp(directory) {
  const client = new Client({ name: "cuttle-test", version: "1.0.0" });
  try {
    await client.connect(new StdioClientTransport({
      command: join(directory, "node_modules", ".bin", "hypertoken"), args: ["mcp"], cwd: directory,
    }));
    const start = await client.callTool({ name: "cuttle_new_game", arguments: {} });
    strictEqual(start.isError, false);
    const list = await client.callTool({ name: "cuttle_list_actions", arguments: {} });
    const menu = /^Menu (\d+)\n0\./.exec(list.content[0].text);
    ok(menu, "Missing numbered Cuttle decision");
    const choice = { name: "cuttle_pick_action", arguments: { menuId: Number(menu[1]), index: 0 } };
    strictEqual((await client.callTool(choice)).isError, false);
    strictEqual((await client.callTool(choice)).isError, true, "Installed MCP accepted a stale decision");
  } finally {
    await client.close();
  }
}

// Copy the reader's files verbatim. No injected imports, aliases or source loader.
export async function checkPackageGuides(root, directory, run) {
  const work = join(directory, "guides");
  await mkdir(work);
  const readPage = async page => (await readFile(join(root, page), "utf8")).replaceAll("\r\n", "\n");
  const reference = await readPage("docs/action-reference/index.md");
  const builtins = reference.split("## Built-in types")[1]?.split("## Dispatch examples")[0];
  ok(builtins, "Missing built-in action reference");
  const documented = [...builtins.matchAll(/`([a-z]+:[a-zA-Z]+)`/g)].map(match => match[1]);
  const registered = run(process.execPath, ["--input-type=module", "-e", `
    import { listActions } from "hypertoken-monorepo/engine";
    console.log(JSON.stringify(listActions()));
  `], work);
  deepStrictEqual(documented.sort(), JSON.parse(registered).sort(), "Action reference differs from installed registry");

  const files = new Map();
  for (const page of [
    "README.md", "docs/quick-start.md", "docs/examples/custom-game.md", "docs/api/model.md",
    "docs/examples/liars-dice.md", "docs/examples/coup.md", "docs/examples/hanabi.md", "docs/examples/poker.md",
    "docs/examples/prisoners-dilemma.md", "docs/examples/blackjack.md", "docs/examples/cuttle.md",
    "docs/concepts/deterministic-replay.md", "docs/testing-games.md", "docs/ai/mcp.md",
  ]) {
    const markdown = await readPage(page);
    for (const [, code] of markdown.matchAll(/^```(?:js|ts|javascript|typescript)\n([\s\S]*?)^```$/gm)) {
      const header = /^\/\/ ([a-z][a-z-]*\.(?:ts|mjs))( \(continued\))?\n/.exec(code);
      ok(header, `Missing example filename in ${page}: ${code.split("\n")[0]}`);
      const [, name, continuation] = header;
      strictEqual(files.has(name), !!continuation, `${page}: check the continuation marker for ${name}`);
      files.set(name, (files.get(name) ?? "") + code);
    }
  }

  // Treat the reference games as application source. A private repository
  // import would fail here even if it passed the checkout's source loader.
  const referenceFiles = [
    "test/referenceGame.ts",
    "examples/liars-dice/LiarsDiceGame.ts", "examples/liars-dice/LiarsDiceBot.ts",
    "examples/liars-dice/LiarsDiceAEC.ts", "examples/liars-dice/index.ts",
    "test/fixtures/liarsDice09.ts", "test/testLiarsDice.ts",
    "examples/coup/CoupGame.ts", "examples/coup/CoupBot.ts", "examples/coup/CoupAEC.ts", "examples/coup/index.ts",
    "test/fixtures/coup09.ts", "test/testCoup.ts",
    "examples/hanabi/HanabiGame.ts", "examples/hanabi/HanabiAEC.ts", "examples/hanabi/index.ts",
    "test/fixtures/hanabi09.ts", "test/testHanabi.ts",
    "examples/poker/PokerGame.ts", "examples/poker/PokerBot.ts", "examples/poker/PokerAEC.ts",
    "examples/poker/HandEvaluator.ts", "examples/poker/HandFeatures.ts", "examples/poker/RewardShaping.ts",
    "examples/poker/SelfPlay.ts", "examples/poker/VectorizedPoker.ts", "examples/poker/index.ts",
    "examples/poker/play.ts", "examples/poker/train-example.ts",
    "test/fixtures/poker09.ts", "test/testPoker.ts", "test/testPokerBot.ts",
    "examples/prisoners-dilemma/PrisonersDilemmaGame.ts", "examples/prisoners-dilemma/PrisonersDilemmaParallel.ts",
    "examples/prisoners-dilemma/strategies.ts", "examples/prisoners-dilemma/tournament.ts",
    "examples/prisoners-dilemma/index.ts", "examples/prisoners-dilemma/pd-cli.ts",
    "test/fixtures/prisonersDilemma09.ts", "test/testPrisonersDilemma.ts",
    "examples/blackjack/BlackjackGame.ts", "examples/blackjack/BlackjackCards.ts",
    "examples/blackjack/BlackjackBot.ts", "examples/blackjack/BlackjackMenu.ts",
    "examples/blackjack/BlackjackEnv.ts", "examples/blackjack/BlackjackAEC.ts",
    "examples/blackjack/index.ts", "examples/blackjack/agents/tournament.ts",
    "test/fixtures/blackjack09.ts", "test/testBlackjackIntegration.ts",
    "examples/cuttle/CuttleGame.ts", "examples/cuttle/CuttleMenu.ts", "examples/cuttle/CuttleAEC.ts",
    "examples/cuttle/index.ts", "examples/cuttle/CuttleTable.ts", "examples/cuttle/CuttleRoomServer.ts",
    "test/fixtures/cuttle09.ts", "test/testCuttle.ts", "test/testCuttleAuthoritative.ts", "test/testCuttlePrivacy.ts",
  ];
  await Promise.all(referenceFiles.map(async name => {
    const destination = join(work, name);
    await mkdir(dirname(destination), { recursive: true });
    await copyFile(join(root, name), destination);
  }));
  const typescript = [...files.keys(), ...referenceFiles].filter(name => name.endsWith(".ts"));
  await Promise.all([...files].map(([name, code]) => writeFile(join(work, name), code)));
  run(join(root, "node_modules", ".bin", "tsc"), [
    "--strict", "--target", "ES2022", "--module", "NodeNext", "--outDir", "out", ...typescript,
  ], work);

  const output = name => run(process.execPath, [name], work).trim().split(/\r?\n/);
  await copyFile(join(root, "test/playBeacon.mjs"), join(work, "out/playBeacon.mjs"));
  deepStrictEqual(output("out/playBeacon.mjs"), ["64 Beacon cases passed"]);
  deepStrictEqual(output("draw.mjs"), ["Dealt: King of hearts"]);
  const firstGame = output("first-game.mjs");
  deepStrictEqual(firstGame, ["Take 1 or Take 2", "Bo won in 2 moves."]);
  deepStrictEqual(output("out/play.js"), ["declare-winner", "Bo"]);
  deepStrictEqual(output("out/play-dice.js"), ["2, 6", "player_0 won in 16 moves."]);
  deepStrictEqual(output("out/play-coup.js"), ["player_1, player_2", "assassin, captain, duke, captain", "player_0 won in 38 moves."]);
  const hanabi = output("out/play-hanabi.js");
  deepStrictEqual(hanabi, ["? 1 1 ? ?", "Played green 1", "5 points in 26 moves."]);
  const poker = output("out/play-poker.js");
  deepStrictEqual(poker, ["fold, allIn", "Next stacks: 150, 80", "80 awarded to Bo, 150 returned to Ada."]);
  const dilemma = output("out/play-dilemma.js");
  deepStrictEqual(dilemma, ["cooperate, defect", "Ada CD: 1, Bo DD: 6"]);
  deepStrictEqual(output("out/train-dilemma.js"), ["Rewards: 5, 0", "Bo sees: 0, 1, 0, 1, 1"]);
  const blackjack = output("out/play-blackjack.js");
  deepStrictEqual(blackjack, ["hit, stand, double", "Round 1: 1010", "Round 2: 985"]);
  deepStrictEqual(output("out/train-blackjack.js"), ["19 features, 6 slots", "Reward: -10, bankroll: 990"]);
  const cuttle = output("out/play-cuttle.js");
  deepStrictEqual(cuttle, ["Player 1: 2S, 3H", "Player 0: hidden", "Verified: 2 points, player_0 to play."]);
  const demo = run(process.execPath, ["out/examples/prisoners-dilemma/pd-cli.js", "--demo"], work);
  ok(demo.includes("Winner: Always Defect"), "Unexpected Prisoner's Dilemma demo winner");
  output("out/test/testLiarsDice.js");
  output("out/test/testCoup.js");
  output("out/test/testHanabi.js");
  output("out/test/testPoker.js");
  output("out/test/testPokerBot.js");
  output("out/test/testPrisonersDilemma.js");
  output("out/test/testBlackjackIntegration.js");
  output("out/test/testCuttle.js");
  output("out/test/testCuttleAuthoritative.js");
  output("out/test/testCuttlePrivacy.js");
  deepStrictEqual(output("out/seats.js"), ["7", "null"]);
  deepStrictEqual(output("out/continue.js"), ["Bo 3", "Bo", "2"]);
  strictEqual(output("out/replay.js").at(-1), "Bo Ada");
  for (const name of ["dice", "observe", "adapters", "simulate", "batch", "test-game", "recover", "ore-deal", "derive-tokens"]) {
    output(`out/${name}.js`);
  }
  await playMcpSeat(work);
  await playCuttleMcp(directory);
  console.log(`Package guides passed: ${documented.length} actions, README, quick start, seven reference games, MCP stdio, replay, privacy and recovery.`);

  const browser = await readPage("docs/browser/index.md");
  const html = /^```html\n([\s\S]*?)^```$/m.exec(browser)?.[1];
  ok(html, "Missing browser quick start");
  return {
    html, game: files.get("first-game.mjs"), outcome: firstGame.at(-1),
    hanabi: hanabi.at(-1), poker: poker.at(-1), dilemma: dilemma.at(-1), blackjack: blackjack.at(-1), cuttle: cuttle.at(-1),
    modules: await Promise.all([
      "play-hanabi.js", "examples/hanabi/HanabiGame.js",
      "play-poker.js", "examples/poker/PokerGame.js", "examples/poker/HandEvaluator.js",
      "play-dilemma.js", "examples/prisoners-dilemma/PrisonersDilemmaGame.js", "examples/prisoners-dilemma/strategies.js",
      "play-blackjack.js", "examples/blackjack/BlackjackGame.js", "examples/blackjack/BlackjackCards.js",
      "play-cuttle.js", "examples/cuttle/CuttleGame.js",
    ].map(async name =>
      [`/${name}`, await readFile(join(work, "out", name))])),
  };
}

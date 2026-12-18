#!/usr/bin/env node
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

import { writeFile } from "node:fs/promises";
import { STRATEGIES } from "./strategies.js";
import { runTournament } from "./tournament.js";

async function main(args: string[]) {
  if (args.includes("--help") || args.includes("-h")) {
    console.info(`Prisoner's Dilemma round robin
npm run pd:tournament -- [options]
  --demo                    Four strategies, 50 rounds per game
  --rounds=N                Rounds per game (default 100)
  --seed=N                  Starting seed (default 0)
  --strategies=key1,key2    Play a subset, in the order listed
  --list-strategies         List keys and descriptions
  --verbose                 Show descriptions and individual results
  --export                  Save tournament-results-<timestamp>.json`);
    return;
  }
  const registry = new Map(Object.entries(STRATEGIES));
  if (args.includes("--list-strategies")) {
    for (const [key, s] of registry) console.info(`${key.padEnd(24)} ${s.name}: ${s.description}`);
    return;
  }
  const option = (name: string) => args.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
  const demo = args.includes("--demo");
  const rounds = Number(option("rounds") ?? (demo ? 50 : 100));
  const seed = Number(option("seed") ?? 0);
  const keys = option("strategies")?.split(",") ?? [...registry.keys()].slice(0, demo ? 4 : registry.size);
  const entries = keys.map(key => {
    const strategy = registry.get(key);
    if (!strategy) throw new Error(`Unknown strategy: ${key}`);
    return strategy;
  });
  const verbose = args.includes("--verbose");
  console.info(`Prisoner's Dilemma: ${entries.length} strategies, ${rounds} rounds per game, seed ${seed}`);
  if (verbose) for (const s of entries) console.info(`${s.name}: ${s.description}`);
  const result = await runTournament(entries, { rounds, seed });
  if (verbose) {
    for (const m of result.matches) console.info(`${m.agent1} ${m.score1} : ${m.score2} ${m.agent2} — ${m.winner}`);
  }
  console.info(`\nFINAL STANDINGS (${result.totalGames} games)\n`);
  console.info("Rank  Strategy                 Score    Avg      W-L-T       Win%    Coop%");
  for (const s of result.standings) {
    const record = `${s.wins}-${s.losses}-${s.ties}`;
    console.info(`${String(s.rank).padEnd(6)}${s.name.padEnd(25)}${String(s.totalScore).padEnd(9)}` +
      `${s.avgScore.padEnd(9)}${record.padEnd(12)}${s.winRate.padEnd(8)}${s.cooperationRate}`);
  }
  const byCooperation = [...result.standings].sort((a, b) => parseFloat(b.cooperationRate) - parseFloat(a.cooperationRate));
  const average = byCooperation.reduce((sum, s) => sum + parseFloat(s.cooperationRate), 0) / byCooperation.length;
  console.info(`\nMost cooperative: ${byCooperation[0].name} (${byCooperation[0].cooperationRate})`);
  console.info(`Least cooperative: ${byCooperation.at(-1)!.name} (${byCooperation.at(-1)!.cooperationRate})`);
  console.info(`Average cooperation: ${average.toFixed(1)}%`);
  console.info(`Winner: ${result.standings[0].name}`);
  if (args.includes("--export")) {
    const file = `tournament-results-${Date.now()}.json`;
    await writeFile(file, JSON.stringify({ seed, ...result }, null, 2));
    console.info(`Results exported to ${file}`);
  }
}

main(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});

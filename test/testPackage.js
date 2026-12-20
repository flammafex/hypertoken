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

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { checkPackageConformance } from "./packageConformance.js";
import { checkPackageGuides } from "./packageGuides.js";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const packageJson = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
const SUBPROCESS_TIMEOUT_MS = 180_000;
const staleSentinel = join(root, "dist", "core", ".package-smoke-stale-sentinel");

function run(command, args, cwd = root, timeoutMs = SUBPROCESS_TIMEOUT_MS) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: timeoutMs,
    killSignal: "SIGKILL",
    maxBuffer: 10 * 1024 * 1024,
  });
  if (result.error || result.signal || result.status !== 0) {
    const reason = result.error?.code === "ETIMEDOUT"
      ? `timed out after ${timeoutMs}ms`
      : result.error?.message ?? (result.signal ? `terminated by ${result.signal}` : `status ${result.status}`);
    throw new Error([
      `${command} ${args.join(" ")} failed: ${reason}`,
      result.stdout,
      result.stderr,
    ].filter(Boolean).join("\n"));
  }
  return result.stdout;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

// release:check runs the unflagged package check. A local smoke run must
// explicitly opt out; an absent or broken CI browser cannot select Node.
const args = process.argv.slice(2);
const nodeOnly = args.length === 1 && args[0] === "--node-only";
assert(!args.length || nodeOnly, "Usage: npm run test:package [-- --node-only]");
assert(!nodeOnly || !process.env.CI, "CI requires Chrome and IndexedDB.");
const chrome = nodeOnly ? null : process.env.CHROME_BIN?.trim();
if (!nodeOnly) {
  assert(chrome, "Set CHROME_BIN to Chrome or Chromium. For a local smoke test only: npm run test:package -- --node-only");
  const version = run(chrome, ["--version"], root, 10_000).trim();
  assert(/\b(Chrome|Chromium)\b/.test(version), `Expected CHROME_BIN to run Chrome or Chromium, got: ${version}`);
  console.log(`Browser conformance: ${version}`);
}

const requiredFiles = [
  "package/dist/core/index.js",
  "package/dist/core/index.d.ts",
  "package/dist/core/browser.js",
  "package/dist/core/model.js",
  "package/dist/core/model.d.ts",
  "package/dist/core/loaders/tokenSetLoader.js",
  "package/dist/engine/Engine.js",
  "package/dist/engine/GameDefinition.d.ts",
  "package/dist/engine/GameReplay.d.ts",
  "package/dist/engine/GameSimulation.d.ts",
  "package/dist/engine/PlayerObservation.d.ts",
  "package/dist/engine/PlayerSession.d.ts",
  "package/dist/engine/PlayerAdapter.d.ts",
  "package/dist/ai/interface/RLPlayer.d.ts",
  "package/dist/ai/interface/SessionAEC.d.ts",
  "package/dist/ai/interface/SessionGym.d.ts",
  "package/dist/ai/interface/SessionParallel.d.ts",
  "package/dist/mcp/PlayerTools.d.ts",
  "package/dist/mcp/PlayerServer.d.ts",
  "package/dist/network/PeerConnection.js",
  "package/dist/core/storage/MemoryAdapter.js",
  "package/dist/cli/index.js",
  "package/dist/mcp/games/blackjack-mcp.js",
  "package/dist/mcp/games/cuttle-mcp.js",
  "package/dist/examples/blackjack/BlackjackGame.js",
  "package/dist/examples/blackjack/BlackjackCards.js",
  "package/dist/examples/blackjack/BlackjackMenu.js",
  "package/dist/examples/blackjack/BlackjackBot.js",
  "package/dist/examples/blackjack/BlackjackEnv.js",
  "package/dist/examples/blackjack/BlackjackAEC.js",
  "package/dist/examples/blackjack/index.d.ts",
  "package/dist/examples/blackjack/token-sets/standard-deck.json",
  "package/dist/examples/cuttle/CuttleGame.js",
  "package/dist/examples/cuttle/CuttleMenu.js",
  "package/dist/examples/cuttle/CuttleAEC.js",
  "package/dist/examples/cuttle/CuttleRoomServer.js",
  "package/dist/examples/cuttle/CuttleTable.js",
  "package/dist/examples/cuttle/index.d.ts",
  "package/dist/examples/coup/CoupGame.js",
  "package/dist/examples/coup/CoupAEC.js",
  "package/dist/examples/hanabi/HanabiGame.js",
  "package/dist/examples/hanabi/HanabiAEC.js",
  "package/dist/examples/liars-dice/LiarsDiceGame.js",
  "package/dist/examples/liars-dice/LiarsDiceAEC.js",
  "package/dist/examples/poker/PokerGame.js",
  "package/dist/examples/poker/PokerBot.js",
  "package/dist/examples/poker/PokerAEC.js",
  "package/dist/examples/poker/index.d.ts",
  "package/dist/examples/prisoners-dilemma/PrisonersDilemmaGame.js",
  "package/dist/examples/prisoners-dilemma/PrisonersDilemmaParallel.js",
  "package/dist/examples/prisoners-dilemma/strategies.js",
  "package/dist/examples/prisoners-dilemma/tournament.js",
  "package/dist/examples/prisoners-dilemma/index.d.ts",
  "package/LICENSE",
  "package/NOTICE",
  "package/README.md",
  "package/CHANGELOG.md",
];

let temporaryDirectory;
try {
  const publicPaths = [
    ".", "./engine", "./model", "./storage", "./storage/filesystem", "./storage/indexeddb",
    "./network", "./mcp", "./rl", "./browser",
  ];
  assert(Object.keys(packageJson.exports).sort().join() === publicPaths.sort().join(),
    "the public package entry points changed");
  // npm pack runs prepack with lifecycle scripts enabled. The sentinel proves
  // that prepack's clean build runs before npm inspects the package contents.
  await mkdir(dirname(staleSentinel), { recursive: true });
  await writeFile(staleSentinel, "stale package smoke artifact\n");
  temporaryDirectory = await mkdtemp(join(tmpdir(), "hypertoken-package-"));

  const packJson = run("npm", [
    "pack",
    "--pack-destination",
    temporaryDirectory,
    "--json",
  ]);
  assert(!existsSync(staleSentinel), "prepack did not clean the stale dist/core sentinel");

  const metadataStart = packJson.indexOf("[");
  assert(metadataStart >= 0, "npm pack did not return JSON metadata");
  const packMetadata = JSON.parse(packJson.slice(metadataStart))[0];
  const tarball = join(temporaryDirectory, packMetadata.filename);
  const integrity = "sha512-" + createHash("sha512").update(await readFile(tarball)).digest("base64");
  assert(packMetadata.name === packageJson.name && packMetadata.version === packageJson.version,
    "npm pack returned a different package or version");
  assert(integrity === packMetadata.integrity, "tarball does not match npm pack integrity");
  const entries = run("tar", ["-tzf", tarball])
    .split("\n")
    .map(entry => entry.trim())
    .filter(Boolean);

  for (const required of requiredFiles) {
    assert(entries.includes(required), `package is missing required file: ${required}`);
  }

  const forbidden = entries.filter(entry =>
    entry.includes("/test/") ||
    entry.startsWith("package/test/") ||
    entry.includes("/browser/") ||
    entry.includes("/benchmark/") ||
    entry.includes("/web/") ||
    entry.endsWith(".map") ||
    (entry.endsWith(".ts") && !entry.endsWith(".d.ts")) ||
    entry.startsWith("package/core/") ||
    entry.startsWith("package/engine/") ||
    entry.startsWith("package/examples/") ||
    entry.startsWith("package/node_modules/")
  );
  assert(forbidden.length === 0, `package contains forbidden files: ${forbidden.join(", ")}`);

  // A fresh npm ci caches locked tarballs but need not fetch registry metadata.
  // Seed resolution from the lock, not the checkout manifest or node_modules:
  // the packed package must still declare everything this consumer needs.
  await copyFile(join(root, "package-lock.json"), join(temporaryDirectory, "package-lock.json"));
  await writeFile(join(temporaryDirectory, "package.json"), JSON.stringify({ private: true, type: "module" }, null, 2));
  run("npm", [
    "install",
    "--ignore-scripts",
    "--offline",
    "--no-audit",
    "--no-fund",
    "--omit=dev",
    "--no-save",
    tarball,
  ], temporaryDirectory);
  for (const tool of ["typescript", "esbuild", "@roamhq/wrtc"]) {
    assert(!existsSync(join(temporaryDirectory, "node_modules", tool)), `consumer installed dev tool: ${tool}`);
  }

  // The checkout has guides and tests that the installed package doesn't ship.
  const readme = await readFile(join(temporaryDirectory, "node_modules", packageJson.name, "README.md"), "utf8");
  for (const [, link] of readme.matchAll(/(?:\]\(|^\[[^\]]+\]:[ \t]+)([^\s)]+)/gm)) {
    const [path] = link.split("#");
    if (!path || /^https?:\/\//.test(path)) continue;
    assert(entries.includes(`package/${path.replace(/^\.\//, "")}`), `Broken installed README link: ${link}`);
  }

  // Resolve the installed package as a web application, without the repository's
  // aliases, polyfills, source loader, or any special handling of .wasm files.
  const web = await build({
    absWorkingDir: temporaryDirectory,
    stdin: {
      contents: `
        export * from "${packageJson.name}";
        export { defineGame as browserGame } from "${packageJson.name}/browser";
        export { token } from "${packageJson.name}/model";
        export { MemoryAdapter } from "${packageJson.name}/storage";
        export { IndexedDBAdapter } from "${packageJson.name}/storage/indexeddb";
      `,
      resolveDir: temporaryDirectory,
    },
    platform: "browser",
    format: "esm",
    bundle: true,
    metafile: true,
    outfile: "web.mjs",
  });
  const webInputs = Object.keys(web.metafile.inputs);
  assert(webInputs.some(file => file.endsWith("/dist/core/browser.js")), "browser condition was not selected");
  assert(!webInputs.some(file => /FilesystemAdapter|@modelcontextprotocol|\/cli\/|\/examples\//.test(file)),
    "web app imported server code");
  assert(Object.values(web.metafile.outputs).every(output => !output.imports.length), "web app has unresolved imports");

  const consumerTypecheck = join(temporaryDirectory, "package-typecheck.ts");
  await writeFile(consumerTypecheck, `
import {
  GameReplayDivergenceError, defineGame, type CompiledGame, type DeepReadonly,
  createHumanAdapter, createMcpAdapter, createRLAdapter,
  simulateMatch, type SimulationAgent, type SimulationOptions, type SimulationResult,
  simulateBatch, type SimulationBatchOptions, type SimulationBatchResult, type SimulationBatchSummary, type SimulationCase,
  type PlayerAdapter, type PlayerMenu, type RLBinding, type RLPlayerFrame, type McpAdapter, type McpObserveResult, type McpPlayResult,
  type GameDefinition, type GameMove, type GameRule, type GameSnapshot, type MoveOutcome, type MoveRejectionCode,
  type GameBackend, type GameCreateOptions, type GameEpisode, type GameRandom, type GameSetupContext, type MoveValidationContext,
  type GameRecord, type GameDecision, type GameRecordValue, type GameReplayCheckpoint, type GameReplayDebugger,
  type RecordedGameDecision,
  type GameStatus, type ObservationDefinition, type PlayerObservation, type PlayerSession, type PlayerMoveOutcome,
} from ${JSON.stringify(packageJson.name)};
import { Engine, parseTokenSetObject, loadTokenSetJSON, type EngineOptions } from "${packageJson.name}/engine";
import { token, draw, compose, split, ordered, drawPool, zones, transfer } from "${packageJson.name}/model";
// @ts-expect-error a decision policy no longer needs the legacy Engine wrapper
import { Agent } from "${packageJson.name}/engine";
// @ts-expect-error local notifications now use observeAction
import { Policy } from "${packageJson.name}/engine";
import { MemoryAdapter, type StorageAdapter } from "${packageJson.name}/storage";
import { FilesystemAdapter } from "${packageJson.name}/storage/filesystem";
import { IndexedDBAdapter } from "${packageJson.name}/storage/indexeddb";
import { PeerConnection, type SyncTransport } from "${packageJson.name}/network";
import { createPlayerMcpServer } from "${packageJson.name}/mcp";
import {
  terminalReward, type RLTransition, type StepResult, SessionParallel, type SessionParallelOptions, type ParallelStepResult,
  SessionGym, type SessionGymOptions, ONNXAgent,
} from "${packageJson.name}/rl";
import { defineGame as webGame } from "${packageJson.name}/browser";
// @ts-expect-error Engine is an advanced import
import { Engine as RootEngine } from "${packageJson.name}";
// @ts-expect-error internal modules are not public even when present in the tarball
import { snapshot } from "${packageJson.name}/engine/gameData.js";

const engineOptions: EngineOptions = {};
const engine: Engine = new Engine(engineOptions);
const stop = engine.observeAction(action => { void action.type; }, { priority: 1 });
stop();
const coin = token("coin", { value: 2 });
// @ts-expect-error frozen token data
coin.data.value = 3;
const chooseSlot: Promise<number> = new ONNXAgent().choose({ observation: [1], actionMask: [true] });
const peer: SyncTransport = new PeerConnection("ws://localhost", engine);
const backends: StorageAdapter[] = [new IndexedDBAdapter(), new FilesystemAdapter()];
const browserDefinition: typeof defineGame = webGame;
// @ts-expect-error apply is a protected dispatch hook, not a second mutation API
engine.apply(engine.history[0]);
const adapter: StorageAdapter = new MemoryAdapter();
const parsed = parseTokenSetObject({ tokens: [] });
const loader: typeof loadTokenSetJSON = loadTokenSetJSON;
void engine;
void adapter;
void parsed;
void loader;

type Moves = { add: { points: number }; reset: void };
type View = { score: number };
const observations: ObservationDefinition<{ total: number }, Moves, View> = {
  players: () => ["Ada"],
  status: state => state.total < 10
    ? { phase: "playing", activePlayers: ["Ada"] }
    : { phase: "finished", winners: ["Ada"] },
  view(context) {
    // @ts-expect-error projections do not receive the host seed
    context.seed;
    // @ts-expect-error projections cannot draw randomness
    context.random;
    return { score: context.state.total };
  },
  legalMoves(context) {
    // @ts-expect-error move enumeration only receives the projected view
    context.state.total;
    return [{ type: "add", payload: { points: 10 - context.view.score } }, { type: "reset" }];
  },
};
const cap: GameRule<{ total: number }, Moves> = {
  name: "cap",
  async resolve(context) {
    const { state, move, reject } = context;
    const random: GameRandom = context.random;
    const sample: number = random.next();
    // @ts-expect-error rule resolution cannot replace its random source
    context.random = random;
    if (move.type === "add" && move.payload.points > 10) reject("Too many points");
    return state.total > 10 ? { total: 10 } : undefined;
  },
};
const rules: GameDefinition<{ total: number }, Moves, { start: number }, View> = {
  id: "score",
  version: 2,
  setup: ({ start }, context) => {
    const { random }: GameSetupContext = context;
    const cards: readonly ("A" | "B")[] = ["A", "B"];
    const shuffled: ("A" | "B")[] = random.shuffle(cards);
    return { total: start };
  },
  install(engine) {
    engine.on("engine:action", () => {});
  },
  moves: {
    add: {
      validate: async (context, { points }) => {
        const validation: MoveValidationContext<{ total: number }> = context;
        // @ts-expect-error validation cannot draw randomness
        context.random;
        return points > 0;
      },
      apply: async (context, { points }) => {
        const index: number = context.random.int(10);
        // @ts-expect-error move application cannot replace its random source
        context.random = context.random;
        return { total: context.state.total + points };
      },
    },
    reset: { apply: () => ({ total: 0 }) },
  },
  rules: [cap],
  observations,
};
async function play() {
  const game: CompiledGame<{ total: number }, Moves, { start: number }, View> = defineGame(rules);
  const simultaneous: SessionParallelOptions<View, Moves> = {
    players: ["Ada"], createMatch: seed => game.create({ start: 1 }, { seed, backend: "memory" }),
    policy: { actionCount: 2, observationSize: 1, encode: source => [source.view.score / 10] },
  };
  const solo: SessionGymOptions<View, Moves> = {
    player: "Ada", policy: simultaneous.policy, createMatch: simultaneous.createMatch, invalidReward: -0.1,
  };
  class Single extends SessionGym<View, Moves> {
    constructor() { super(solo); }
    render() { const score: number = this.current().view.score; }
  }
  const single = new Single();
  const gymSetup: StepResult = await single.resetResult(8);
  const mask: boolean[] = single.getActionMask();
  await single.close();
  class Parallel extends SessionParallel<View, Moves> {
    constructor() { super(simultaneous); }
    render() { const score: number = this.current("Ada").view.score; }
  }
  const parallel = new Parallel();
  await parallel.reset(7);
  const round: ParallelStepResult = await parallel.step({ Ada: 0 });
  // @ts-expect-error parallel actions are numeric slots, not game commands
  await parallel.step({ Ada: { type: "reset" } });
  await parallel.close();
  const createOptions = { seed: 42, record: true } satisfies GameCreateOptions;
  const match = await game.create({ start: 1 }, createOptions);
  const backend: GameBackend = "memory";
  const episode = await game.create({ start: 1 }, { ...createOptions, backend });
  const simulated: GameEpisode<{ total: number }, Moves, View, true> = episode;
  await simulateMatch(simulated, { maxDecisions: 0, agents: {} });
  const recovered = await game.replay(episode.exportRecord());
  recovered.snapshot();
  // @ts-expect-error disposable matches have no document Engine
  episode.engine;
  // @ts-expect-error no branch history on a memory episode
  episode.fork();
  // @ts-expect-error no snapshots on a memory episode
  episode.snapshot();
  // @ts-expect-error unknown backend
  await game.create({ start: 1 }, { backend: "mem" });
  await episode.close();
  const independent = match.fork();
  await independent.whenIdle();
  independent.compact();
  await independent.close();
  const seed: number = match.seed;
  // @ts-expect-error the host seed is read-only
  match.seed = 7;
  const move: GameMove<Moves> = { type: "add", payload: { points: 2 } };
  await match.play("Ada", move);
  await match.play("Ada", { type: "reset" });
  const result: MoveOutcome = await match.playChecked("Ada", move);
  if (result.status === "accepted") {
    const applied: readonly string[] = result.appliedRules;
    // @ts-expect-error only a rejected move has a rejection code
    result.code;
  } else if (result.status === "rejected") {
    const code: MoveRejectionCode = result.code;
  } else {
    const changed: boolean = result.stateMayHaveChanged;
  }
  // @ts-expect-error checked moves enforce the same payload type
  await match.playChecked("Ada", { type: "add", payload: "two" });
  const record: GameRecord<Moves> = match.exportRecord();
  const recordVersion: 2 = record.version;
  const initial: GameReplayCheckpoint = record.initial;
  const entry: RecordedGameDecision<Moves> = record.decisions[0];
  const after: GameReplayCheckpoint = entry.after;
  const appliedRules: readonly string[] = entry.appliedRules;
  const command: GameDecision<Moves> = { player: entry.player, move: entry.move };
  if (entry.move.type === "add") {
    // @ts-expect-error a frozen record does not have mutable payloads
    entry.move.payload.points = 100;
  }
  // @ts-expect-error plain decisions do not expose replay evidence
  command.after;
  // @ts-expect-error recorded rule names are read-only
  entry.appliedRules.push("cap");
  const options: GameRecordValue | undefined = record.options;
  // @ts-expect-error record metadata is read-only
  record.seed = 7;
  // @ts-expect-error the decision sequence is read-only
  record.decisions.push(entry);
  const input: unknown = JSON.parse(JSON.stringify(record));
  const replayed = await game.replay(input).catch((error: unknown) => {
    if (error instanceof GameReplayDivergenceError) {
      const index: number | null = error.decisionIndex;
      const component: "position" | "random" | "observations" | "rules" = error.component;
    }
    throw error;
  });
  const replayedMatch: typeof match = replayed;
  // @ts-expect-error replay preserves the game's move payload types
  await replayed.play("Ada", { type: "add", payload: "two" });
  const debug = await game.debugReplay(input);
  const cursor: GameReplayDebugger<{ total: number }, Moves, View> = debug;
  const changedPosition: boolean = await debug.stepForward();
  const checkpoint: GameReplayCheckpoint = debug.checkpoint;
  const prior: RecordedGameDecision<Moves> | null = debug.previousDecision;
  const projectedScore: number = debug.observe("Ada").view.score;
  const positionScore: number = debug.state.total;
  const continuation: typeof match = debug.fork();
  // @ts-expect-error debugger positions are read-only
  debug.state.total = 2;
  // @ts-expect-error change the cursor through navigation
  debug.index = 0;
  // @ts-expect-error the internal engine cannot be accessed
  debug.engine;
  // @ts-expect-error play only on a fork
  await debug.play("Ada", move);
  await debug.close();
  const saved: DeepReadonly<GameSnapshot> = match.snapshot();
  const branch = game.restore(saved).fork();
  const publicStatus: GameStatus = branch.status();
  const agent: SimulationAgent<View, Moves> = async (observation, random) => {
    const score: number = observation.view.score;
    // @ts-expect-error simulation agents have no access to the host position
    observation.state;
    // @ts-expect-error the agent draws from its own stream, without a seed or cursor
    random.cursor;
    return random.int(observation.legalMoves.length);
  };
  const config: SimulationOptions<View, Moves> = { agents: { Ada: agent }, maxDecisions: 4, agentSeed: 1 };
  const report: SimulationResult<Moves> = await simulateMatch(branch.fork(), config);
  if (report.status === "finished") {
    const winners: readonly string[] = report.winners;
  } else if (report.status === "rejected") {
    const code: MoveRejectionCode = report.code;
    if (report.move.type === "add") {
      const points: number = report.move.payload.points;
    }
  }
  // @ts-expect-error agents choose a menu index rather than submitting their own payload
  await simulateMatch(branch, { maxDecisions: 1, agents: { Ada: () => move } });
  // @ts-expect-error a simulation needs a decision budget
  await simulateMatch(branch, { agents: { Ada: agent } });
  const experiment: SimulationBatchOptions<View, Moves> = {
    seed: 42, count: 3, maxDecisions: 5, record: "unfinished",
    createAgents: async index => ({ Ada: agent }),
  };
  const batch: SimulationBatchResult<Moves> = await simulateBatch(game, { start: 1 }, experiment);
  const totals: SimulationBatchSummary = batch.summary;
  const example: SimulationCase<Moves> = batch.cases[0];
  const prefix: GameRecord<Moves> | undefined = example.record;
  const failures: number = totals.statusCounts.failed;
  // @ts-expect-error the batch uses the game's setup options
  await simulateBatch(game, { start: "one" }, experiment);
  // @ts-expect-error case summaries are immutable
  batch.cases.push(example);
  // @ts-expect-error start indices do not replace a required count
  await simulateBatch(game, { start: 1 }, { seed: 1, startIndex: 5, maxDecisions: 1, createAgents: () => ({}) });
  const observed: PlayerObservation<View, Moves> = branch.observe("Ada");
  const status: GameStatus = observed.status;
  if (status.phase === "playing") await branch.play(observed.player, observed.legalMoves[0]);
  // @ts-expect-error the host position is not part of the player view
  observed.view.total;
  // @ts-expect-error the player view does not include the host seed
  observed.view.seed;
  // @ts-expect-error the player view cannot draw randomness
  observed.view.random;
  // @ts-expect-error the observation does not include the Engine
  observed.engine;
  // @ts-expect-error the observation does not include the host seed
  observed.seed;
  // @ts-expect-error observations cannot draw randomness
  observed.random;
  // @ts-expect-error choices are read-only
  observed.legalMoves.push(move);
  const session: PlayerSession<View, Moves> = branch.forPlayer("Ada");
  const current: PlayerObservation<View, Moves> = session.observe();
  const decision: PlayerMoveOutcome = await session.play(current.legalMoves[0]);
  if (decision.status === "accepted") {
    // @ts-expect-error only the host sees which rules fired
    decision.appliedRules;
  } else if (decision.status === "rejected") {
    const code: "ILLEGAL_MOVE" | "INVALID_PLAYER" | "BUSY" | "STALE_POSITION" = decision.code;
    // @ts-expect-error the session never exposes the game's rejection text
    decision.message;
  }
  // @ts-expect-error the player has no Engine access
  session.engine;
  // @ts-expect-error only the host can close the match
  await session.close();
  // @ts-expect-error the player has no access to the host seed
  session.seed;
  // @ts-expect-error the session cannot draw randomness
  session.random;
  // @ts-expect-error only the host can export a game record
  session.exportRecord();
  // @ts-expect-error a player session cannot replay a game record
  await session.replay(input);
  // @ts-expect-error replay debugging is host-only
  await session.debugReplay(input);
  // @ts-expect-error a session's identity is fixed
  session.player = "Bo";
  // @ts-expect-error observations cannot be requested for another player
  session.observe("Bo");
  // @ts-expect-error the session supplies the player ID
  await session.play("Bo", move);
  // @ts-expect-error the session still requires the declared payload
  await session.play({ type: "add", payload: { points: "two" } });
  const ui: PlayerAdapter<PlayerMenu<View, Moves>> = createHumanAdapter(session, (command, source) =>
    command.type === "add" ? String(command.payload.points + source.view.score) : "Reset");
  const menu = ui.observe();
  const selected: PlayerMoveOutcome = await ui.play(menu.menuId, menu.choices[0].index);
  const tools: McpAdapter<View, Moves> = createMcpAdapter(session);
  const reply: McpObserveResult<View, Moves> = await tools.callTool("game_observe");
  if (!reply.isError) {
    const score: number = reply.structuredContent.view.score;
    // @ts-expect-error the MCP menu has no host-only fields
    reply.structuredContent.view.total;
    const choice: GameMove<Moves> = reply.structuredContent.choices[0].move;
    const play: McpPlayResult = await tools.callTool("game_play", { menuId: reply.structuredContent.menuId, index: 0 });
    if (!play.isError) {
      const accepted: "accepted" = play.structuredContent.status;
      // @ts-expect-error MCP replies never include rule traces
      play.structuredContent.appliedRules;
    }
  }
  const server = createPlayerMcpServer(session);
  const binding: RLBinding = { fromStart: true };
  const policy: PlayerAdapter<RLPlayerFrame> = createRLAdapter(session, {
    observationSize: 1, actionCount: 2,
    encode(source) {
      // @ts-expect-error encoders have no host state
      source.state.total;
      return [source.view.score];
    },
    actionId: command => command.type === "add" ? 1 : 0,
    reward(transition: RLTransition<View, Moves>) {
      // @ts-expect-error rewards compare seat observations, never host state
      transition.after.state;
      return transition.after.view.score - (transition.before?.view.score ?? 0) + terminalReward(transition);
    },
    info: ({ after: { view } }) => ({ score: view.score }),
  }, binding);
  const frame = policy.observe();
  const reported: unknown = frame.info.score;
  const step: DeepReadonly<StepResult> = frame;
  // @ts-expect-error numeric observations are frozen
  frame.observation.push(1);
  await policy.play(frame.menuId, frame.actionMask.indexOf(true));
  // @ts-expect-error adapters take a seat, never a host match
  createHumanAdapter(match);
  // @ts-expect-error a selection requires its original menu ID
  await ui.play(0);
  // @ts-expect-error no raw moves through the indexed interface
  await policy.play(frame.menuId, move);
  // @ts-expect-error policy frames only carry numeric observations
  frame.view;
  await branch.play("Ada", move);
  await branch.persist(adapter, "test");
  const resumed = await game.resume(adapter, "test");
  if (resumed) {
    // @ts-expect-error a save may not contain a recording
    resumed.exportRecord();
    if (resumed.recording) resumed.fork().exportRecord();
    const previousScore: number = resumed.observe("Ada").view.score;
    await resumed.play("Ada", { type: "reset" });
  }
  // @ts-expect-error a bare Engine snapshot lacks the game identity
  game.restore(engine.snapshot());
  // @ts-expect-error reconstruction preserves the game's move types
  await branch.play("Ada", { type: "add", payload: { points: false } });
  // @ts-expect-error a missing save returns null
  resumed.state.total;
  const score: number = match.state.total;
  // @ts-expect-error setup requires a starting score
  await game.create();
  // @ts-expect-error unknown moves are not engine commands
  await match.play("Ada", { type: "stack:draw" });
  // @ts-expect-error add requires a payload
  await match.play("Ada", { type: "add" });
  // @ts-expect-error points must be numeric
  await match.play("Ada", { type: "add", payload: { points: "two" } });
  // @ts-expect-error reset takes no payload
  await match.play("Ada", { type: "reset", payload: { points: 1 } });

  const inferredGame = defineGame({
    id: "inferred",
    setup: () => ({ total: 0 }),
    moves: { add: { apply: ({ state }, points: number) => ({ total: state.total + points }) } },
    observations: {
      players: () => ["Ada"],
      status: () => ({ phase: "playing", activePlayers: ["Ada"] }),
      view: ({ state }) => ({ visible: state.total }),
      legalMoves: ({ view }) => [{ type: "add", payload: view.visible + 2 }],
    },
  });
  const inferred = await inferredGame.create();
  await simulateBatch(inferredGame, undefined, {
    count: 1, seed: 0, maxDecisions: 2,
    createAgents: index => ({ Ada: ({ view, legalMoves }) => {
      const score: number = view.visible;
      const amount: number = legalMoves[0].payload;
      // @ts-expect-error agents in a batch still receive only their projected view
      view.total;
      return index;
    } }),
  });
  await inferredGame.create(undefined, createOptions);
  const visible: number = inferred.observe("Ada").view.visible;
  await simulateMatch(inferred.fork(), { maxDecisions: 2, agents: { Ada: ({ view, legalMoves }) => {
    const points: number = view.visible;
    const amount: number = legalMoves[0].payload;
    return 0;
  } } });
  const seat = inferred.forPlayer("Ada");
  const projected: number = seat.observe().view.visible;
  await seat.play({ type: "add", payload: 2 });
  // @ts-expect-error sessions preserve inferred move types
  await seat.play({ type: "add", payload: "two" });
  await inferred.play("Ada", { type: "add", payload: 2 });
  // @ts-expect-error the handler's numeric payload is inferred
  await inferred.play("Ada", { type: "add", payload: "two" });
  return score;
}

async function capabilities(enabled: boolean) {
  const plain = defineGame({
    id: "plain", setup: () => ({ pile: [1] }),
    moves: {
      wait: { apply: ({ state }) => state },
      add: { apply: ({ state }, n: number) => ({ pile: [...state.pile, n] }) },
      replace: { apply: (_, card: { rank: number }) => ({ pile: [card.rank] }) },
    },
  });
  const host = await plain.create();
  const typed: CompiledGame<{ pile: number[] }, { wait: void; add: number; replace: { rank: number } }> = plain;
  host.state.pile.push(1); // detached host reads remain mutable
  await host.play("A", { type: "wait" });
  await host.play("A", { type: "replace", payload: { rank: 2 } });
  // @ts-expect-error the inferred object payload keeps its field types
  await host.play("A", { type: "replace", payload: { rank: "two" } });
  // @ts-expect-error a handler without a payload parameter doesn't take a payload
  await host.play("A", { type: "wait", payload: 1 });
  // @ts-expect-error mixed move tables still require the declared payload
  await host.play("A", { type: "add" });
  // @ts-expect-error no observations were defined
  host.fork().forPlayer("A");
  // @ts-expect-error no observations on a restored host either
  plain.restore(host.snapshot()).observe("A");
  // @ts-expect-error no recording by default
  host.fork().exportRecord();
  // @ts-expect-error no simulation without a legal menu
  await simulateMatch(host, { agents: {}, maxDecisions: 0 });
  // @ts-expect-error no batch without observations
  await simulateBatch(plain, undefined, { seed: 0, count: 1, maxDecisions: 1, createAgents: () => ({}) });
  const dynamic = await plain.create(undefined, { record: enabled });
  if (dynamic.recording) {
    const debug = await plain.debugReplay(dynamic.exportRecord());
    debug.fork().exportRecord();
    // @ts-expect-error positions from the debugger are recursively frozen
    debug.state.pile.push(2);
    // @ts-expect-error debugging does not add observations
    debug.status();
  }
  // @ts-expect-error installation is synchronous
  defineGame({ id: "async", setup: () => ({}), moves: {}, async install() {} });
  // @ts-expect-error setup must return a position synchronously
  defineGame({ id: "async", setup: async () => ({ n: 0 }), moves: {} });
  defineGame({
    id: "async-view", setup: () => ({}), moves: {},
    observations: {
      players: () => ["A"], status: () => ({ phase: "finished", winners: [] }),
      // @ts-expect-error projections must return a view synchronously
      view: async () => ({ score: 1 }), legalMoves: () => [],
    },
  });
}

type Nested = { cards: { rank: number }[] };
type Deal = { deal: { card: { rank: number } } };
export const deep = defineGame<Nested, Deal, void, Nested>({
  id: "deep", setup: () => ({ cards: [{ rank: 2 }] }),
  moves: { deal: {
    validate({ state }, payload) {
      // @ts-expect-error validation cannot edit nested payload properties
      payload.card.rank = 0;
      return true;
    },
    apply({ state }) {
      // @ts-expect-error callbacks cannot edit nested state
      state.cards[0].rank++;
      return state;
    },
  } },
  observations: {
    players: () => ["A"], status: () => ({ phase: "playing", activePlayers: ["A"] }),
    view: ({ state }) => state,
    legalMoves: ({ view }) => [{ type: "deal", payload: { card: view.cards[0] } }],
  },
});
const deepMatch = await deep.create();
export const playerTools = createMcpAdapter(deepMatch.forPlayer("A"));
const observation = deepMatch.observe("A");
// @ts-expect-error nested arrays in views are frozen
observation.view.cards.pop();
// @ts-expect-error commands in legal menus are deeply frozen
observation.legalMoves[0].payload.card.rank = 1;
await deepMatch.play("A", observation.legalMoves[0]);
`);
  for (const [module, resolution] of [["NodeNext", "NodeNext"], ["ESNext", "Bundler"]]) {
    run(join(root, "node_modules", ".bin", "tsc"), [
      "--declaration", "--emitDeclarationOnly", "--strict", "--target", "ES2022", "--module", module,
      "--moduleResolution", resolution, consumerTypecheck,
    ], temporaryDirectory);
    const declarations = await readFile(join(temporaryDirectory, "package-typecheck.d.ts"), "utf8");
    assert(!declarations.includes(`${packageJson.name}/`) && !declarations.includes("node_modules"),
      `re-exporting a game or adapter exposed an internal module with ${resolution} resolution`);
  }

  const smokeModule = join(temporaryDirectory, "package-smoke.mjs");
  await writeFile(smokeModule, `
import { deepStrictEqual, rejects, strictEqual, throws } from "node:assert/strict";
import { webcrypto } from "node:crypto";

const packageName = ${JSON.stringify(packageJson.name)};
const pkg = await import(packageName);
const gameAPI = [
  "GameReplayDivergenceError", "createHumanAdapter", "createMcpAdapter", "createRLAdapter",
  "defineGame", "simulateBatch", "simulateMatch",
];
deepStrictEqual(Object.keys(pkg), gameAPI);
for (const path of [
  "core/index.js", "core/storage/MemoryAdapter.js", "engine/Engine.js", "engine/gameData.js",
  "network/PeerConnection.js", "mcp/PlayerServer.js", "cli/index.js", "ai/interface/Gym.js",
  "benchmark/ActionProfiler.js", "dist/core/index.js", "examples/cuttle/CuttleGame.js", "package.json",
]) {
  await rejects(import(packageName + "/" + path), { code: "ERR_PACKAGE_PATH_NOT_EXPORTED" });
}
const advanced = await import(packageName + "/engine");
const modeling = await import(packageName + "/model");
strictEqual("Agent" in advanced || "Policy" in advanced, false);
const network = await import(packageName + "/network");
const rl = await import(packageName + "/rl");
const { FilesystemAdapter } = await import(packageName + "/storage/filesystem");
strictEqual(typeof network.ConsensusCore, "function");
strictEqual(typeof network.AuthoritativeServer, "function");
strictEqual(typeof rl.AECEnvironment, "function");
strictEqual(typeof rl.SessionAEC, "function");
strictEqual(typeof rl.SessionGym, "function");
strictEqual(typeof rl.SessionParallel, "function");
strictEqual(rl.createRLAdapter, pkg.createRLAdapter);
strictEqual(new rl.ONNXAgent().selectAction(new Float32Array([7, 1]), [false, true]), 1);
strictEqual(advanced.listActions().length, 81);
globalThis.crypto ??= webcrypto;
const web = await import("./web.mjs");
strictEqual(web.browserGame, web.defineGame);
deepStrictEqual(web.token("coin", { value: 2 }), modeling.token("coin", { value: 2 }));
strictEqual(typeof web.IndexedDBAdapter, "function");
deepStrictEqual(Object.keys(await import(packageName + "/browser")), gameAPI);
const counter = (step) => pkg.defineGame({
  id: "counter-" + step,
  setup: () => ({ count: 0 }),
  moves: { tick: { apply: ({ state }) => ({ count: state.count + step }) } },
  observations: {
    players: () => ["A", "B"],
    status: () => ({ phase: "playing", activePlayers: ["A", "B"] }),
    view: ({ player, state }) => ({ own: player === "A" ? state.count : -state.count }),
    legalMoves: () => [{ type: "tick" }],
  },
  rules: [{
    name: "bonus",
    async resolve({ state, reject }) {
      if (state.count > 3) reject("Limit reached");
      if (state.count < -1) throw new Error("Scoring failed");
      if (state.count === 2) return { count: 3 };
    },
  }],
});
const up = await counter(1).create();
const down = await counter(-1).create();
const simulatedGame = counter(1);
const trial = await simulatedGame.create(undefined, { seed: 42, record: true });
const simulation = await pkg.simulateMatch(trial, {
  maxDecisions: 2, agentSeed: 7,
  agents: { A: async ({ view, legalMoves }, random) => {
    if (!("own" in view) || "count" in view) throw new Error("invalid simulation view");
    return random.int(legalMoves.length);
  } },
});
deepStrictEqual(simulation, { status: "limit", decisionCount: 2, activePlayers: ["A", "B"] });
deepStrictEqual(trial.status(), { phase: "playing", activePlayers: ["A", "B"] });
deepStrictEqual(trial.state, { count: 3 });
const simulatedReplay = await simulatedGame.replay(trial.exportRecord());
deepStrictEqual(simulatedReplay.state, trial.state, "simulation did not record normal checked moves");
const experiment = {
  seed: 42, count: 4, maxDecisions: 3, record: "unfinished",
  createAgents: index => ({ A: () => index === 2 ? -1 : 0 }),
};
const batch = await pkg.simulateBatch(simulatedGame, undefined, experiment);
deepStrictEqual(batch.summary.statusCounts, { finished: 0, limit: 0, stalled: 0, rejected: 3, failed: 1 });
const repeat = await pkg.simulateBatch(simulatedGame, undefined, { ...experiment, startIndex: 2, count: 1 });
deepStrictEqual(repeat.cases, [batch.cases[2]], "individual batch case did not reproduce");
const beforeRejection = await simulatedGame.replay(batch.cases[0].record);
deepStrictEqual(beforeRejection.state, trial.state, "batch replay did not restore the accepted prefix");
const debug = await simulatedGame.debugReplay(batch.cases[0].record);
await debug.seek(debug.length);
deepStrictEqual(debug.previousDecision.appliedRules, ["bonus"]);
await debug.stepBack();
deepStrictEqual(debug.state, { count: 1 });
deepStrictEqual(debug.observe("B").view, { own: -1 });
const alternative = debug.fork();
await debug.stepForward();
deepStrictEqual(debug.state, beforeRejection.state);
await debug.close();
await alternative.play("B", { type: "tick" });
deepStrictEqual(alternative.exportRecord().decisions.map(d => d.player), ["A", "B"]);
deepStrictEqual(batch.cases[0].record.decisions.map(d => d.player), ["A", "A"]);
await Promise.all([up.play("A", { type: "tick" }), down.play("B", { type: "tick" })]);
if (up.state.count !== 1 || down.state.count !== -1) throw new Error("game moves were not isolated");
const { MemoryAdapter } = await import(packageName + "/storage");
const adapter = new MemoryAdapter();
await up.persist(adapter, "counter");
const saved = JSON.parse(JSON.stringify(up.snapshot()));
const resumed = await counter(1).resume(adapter, "counter");
for (const match of [up.fork(), counter(1).restore(saved), resumed]) {
  const seat = match.forPlayer("A");
  const observed = seat.observe();
  if (observed.view.own !== 1 || match.observe("B").view.own !== -1 || "state" in observed || "engine" in seat) {
    throw new Error("reconstructed match did not project a player-specific view");
  }
  const result = await seat.play(observed.legalMoves[0]);
  if (result.status !== "accepted" || "appliedRules" in result || seat.observe().view.own !== 3 ||
      up.state.count !== 1) throw new Error("match reconstruction lost game behavior or changed its parent");
}
const awarded = await up.playChecked("A", { type: "tick" });
if (awarded.status !== "accepted" || awarded.appliedRules.join() !== "bonus" || up.state.count !== 3) {
  throw new Error("checked move did not settle its rules");
}
const refused = await up.playChecked("A", { type: "tick" });
const failed = await down.playChecked("B", { type: "tick" });
if (refused.status !== "rejected" || refused.code !== "ILLEGAL_MOVE" || up.state.count !== 3 ||
    failed.status !== "failed" || failed.stateMayHaveChanged || down.state.count !== -1) {
  throw new Error("unsuccessful move changed the position or returned the wrong outcome");
}
const drawGame = (offset = 0) => pkg.defineGame({
  id: "seeded-draws",
  setup: (_, { random }) => ({ draw: random.next() }),
  moves: { draw: { apply: ({ random }) => ({ draw: random.next() + offset }) } },
});
const draws = drawGame();
const seed = 42;
const seeded = await draws.create(undefined, { seed, record: true });
const twin = await draws.create(undefined, { seed });
if (seeded.seed !== seed || twin.seed !== seed || seeded.state.draw !== twin.state.draw) {
  throw new Error("equal match seeds did not produce equal setup draws");
}
await seeded.play("A", { type: "draw" });
const previous = seeded.state.draw;
const restored = draws.restore(JSON.parse(JSON.stringify(seeded.snapshot())));
const forked = seeded.fork();
await seeded.play("A", { type: "draw" });
const next = seeded.state.draw;
if (!(next >= 0 && next < 1) || next === previous) {
  throw new Error("seeded moves did not advance the draw stream");
}
const record = JSON.parse(JSON.stringify(seeded.exportRecord()));
const webDraws = web.defineGame({
  id: draws.id, setup: (_, { random }) => ({ draw: random.next() }),
  moves: { draw: { apply: ({ random }) => ({ draw: random.next() }) } },
});
const webMatch = await webDraws.replay(record);
deepStrictEqual(webMatch.state, seeded.state);
const files = new FilesystemAdapter({ dir: "./saves" });
await webMatch.persist(files, "cross-platform");
const loadedMatch = await draws.resume(files, "cross-platform");
strictEqual(loadedMatch.recording, true);
deepStrictEqual(loadedMatch.exportRecord(), record);
await webMatch.close();
await loadedMatch.close();
await seeded.whenIdle();
seeded.compact();
deepStrictEqual(seeded.exportRecord(), record);
const invalid = await seeded.playChecked("A", { type: "draw", payload: { invalid: [, 1] } });
if (invalid.status !== "failed" || invalid.stateMayHaveChanged) throw new Error("lossy command was not refused");
deepStrictEqual(seeded.exportRecord(), record);
await seeded.close();
await seeded.close();
await rejects(seeded.play("A", { type: "draw" }), /closed/);
if (record.format !== "hypertoken.game-record" || record.version !== 2 || record.gameId !== draws.id ||
    record.gameVersion !== draws.version || record.seed !== seed || record.decisions.length !== 2) {
  throw new Error("installed game exported an invalid record");
}
const isDrawCheckpoint = checkpoint =>
  typeof checkpoint?.position === "string" && /^[0-9a-f]{16}$/.test(checkpoint.position) &&
  Number.isInteger(checkpoint.cursor) && checkpoint.cursor >= 0 && checkpoint.cursor <= 0xffff_ffff &&
  !Object.hasOwn(checkpoint, "observations");
if (!isDrawCheckpoint(record.initial) || !record.decisions.every(entry => isDrawCheckpoint(entry.after))) {
  throw new Error("installed game exported invalid replay checkpoints");
}
deepStrictEqual(record.decisions.map(({ after, ...decision }) => decision),
  Array.from({ length: 2 }, () => ({ player: "A", move: { type: "draw" }, appliedRules: [] })),
  "installed game exported invalid recorded decisions");
const prefix = { ...record, decisions: record.decisions.slice(0, 1) };
for (const match of [restored, forked]) {
  deepStrictEqual(match.exportRecord(), prefix, "match reconstruction changed the recorded prefix");
  await match.play("A", { type: "draw" });
  if (match.seed !== seed || match.state.draw !== next) {
    throw new Error("match reconstruction did not preserve the seeded draw stream");
  }
  deepStrictEqual(match.exportRecord(), record, "match reconstruction recorded different evidence for the next draw");
}
const replayedPrefix = await draws.replay(prefix);
if (replayedPrefix.state.draw !== previous) throw new Error("record replay did not reproduce the decision prefix");
deepStrictEqual(JSON.parse(JSON.stringify(replayedPrefix.exportRecord())), prefix, "prefix replay changed the record");
const replayed = await draws.replay(record);
deepStrictEqual(replayed.state, { draw: next }, "record replay did not reproduce the next draw");
await rejects(() => drawGame(1).replay(record), error =>
  error instanceof pkg.GameReplayDivergenceError && error.decisionIndex === 0 && error.component === "position",
  "replay did not identify the first divergent position for a changed definition with the same identity");
const shared = await counter(1).create();
const human = pkg.createHumanAdapter(shared.forPlayer("A"));
const model = pkg.createMcpAdapter(shared.forPlayer("B"));
const policy = pkg.createRLAdapter(shared.forPlayer("A"), {
  observationSize: 1, actionCount: 1, encode: ({ view }) => [view.own],
});
await human.play(human.observe().menuId, 0);
const menu = (await model.callTool("game_observe")).structuredContent;
const submitted = await model.callTool("game_play", { menuId: menu.menuId, index: 0 });
const input = policy.observe();
if (menu.view.own !== -1 || submitted.isError || input.observation[0] !== 3 || !input.actionMask[0] ||
    (await policy.play(input.menuId, 0)).code !== "ILLEGAL_MOVE") {
  throw new Error("installed adapters did not share the match and its move checks");
}
const { createPlayerMcpServer } = await import(packageName + "/mcp");
const server = createPlayerMcpServer(shared.forPlayer("B"));
await server.close();
const loaded = await advanced.loadTokenSetJSON("https://package.test/tokens.json", async () => ({
  ok: true,
  status: 200,
  statusText: "OK",
  json: async () => ({ tokens: [{ id: "package-token" }] }),
}));
if (loaded.tokens[0].id !== "package-token") throw new Error("public token loader failed");
await adapter.save("smoke", "ok");
if ((await adapter.load("smoke")).data !== "ok") throw new Error("MemoryAdapter failed");
let profileCalls = 0;
const profiler = {
  record(_type, fn) { profileCalls++; return fn(); },
  async recordAsync(_type, fn) { profileCalls++; return fn(); },
};
const engine = new advanced.Engine({ profiler });
throws(() => engine.apply(new advanced.Action("space:createZone", { name: "bypass" })), /active dispatch/);
await engine.dispatch("space:createZone", { name: "package-smoke" });
if (profileCalls < 1) throw new Error("explicit profiler injection was not used");
`);
  run(process.execPath, [smokeModule], temporaryDirectory);

  const cliPath = join(temporaryDirectory, "node_modules", ".bin", "hypertoken");
  const cliOutput = run(cliPath, ["--version"], temporaryDirectory).trim();
  assert(cliOutput === `hypertoken v${packageJson.version}`, `unexpected CLI version output: ${cliOutput}`);
  for (const command of ["relay", "mcp", "bridge"]) {
    const help = run(cliPath, [command, "--help"], temporaryDirectory);
    assert(help.includes(`hypertoken ${command} `), `missing CLI help for ${command}`);
  }

  const quickStart = await checkPackageGuides(root, temporaryDirectory, run);
  await checkPackageConformance(temporaryDirectory, packageJson.name, quickStart, chrome);
  console.log(`Package smoke passed: ${entries.length} tarball entries; offline install, CLI, exports, NodeNext and Bundler types, and browser module replay verified.`);
  if (!nodeOnly) console.log(`Verified ${packMetadata.filename}: ${integrity}`);
} finally {
  await rm(staleSentinel, { force: true });
  if (temporaryDirectory) await rm(temporaryDirectory, { recursive: true, force: true });
}

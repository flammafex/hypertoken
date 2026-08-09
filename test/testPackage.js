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
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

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

const requiredFiles = [
  "package/dist/core/index.js",
  "package/dist/core/index.d.ts",
  "package/dist/core/loaders/tokenSetLoader.js",
  "package/dist/engine/Engine.js",
  "package/dist/network/PeerConnection.js",
  "package/dist/core/storage/MemoryAdapter.js",
  "package/dist/cli/index.js",
  "package/dist/mcp/games/blackjack-mcp.js",
  "package/dist/mcp/games/cuttle-mcp.js",
  "package/dist/examples/blackjack/game.js",
  "package/dist/examples/blackjack/token-sets/standard-deck.json",
  "package/dist/examples/cuttle/CuttleGame.js",
  "package/LICENSE",
  "package/NOTICE",
  "package/README.md",
  "package/CHANGELOG.md",
];

let temporaryDirectory;
try {
  // npm pack runs prepack with lifecycle scripts enabled. The sentinel proves
  // that prepack's clean build runs before npm inspects the package contents.
  await mkdir(dirname(staleSentinel), { recursive: true });
  await writeFile(staleSentinel, "stale package smoke artifact\n");
  temporaryDirectory = await mkdtemp(join(tmpdir(), "hypertoken-package-") );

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
    entry.includes("/web/") ||
    entry.endsWith(".map") ||
    (entry.endsWith(".ts") && !entry.endsWith(".d.ts")) ||
    entry.startsWith("package/core/") ||
    entry.startsWith("package/engine/") ||
    entry.startsWith("package/examples/") ||
    entry.startsWith("package/node_modules/")
  );
  assert(forbidden.length === 0, `package contains forbidden files: ${forbidden.join(", ")}`);

  await writeFile(join(temporaryDirectory, "package.json"), JSON.stringify({ private: true }, null, 2));
  run("npm", [
    "install",
    "--ignore-scripts",
    "--offline",
    "--no-audit",
    "--no-fund",
    "--no-package-lock",
    "--no-save",
    tarball,
  ], temporaryDirectory);

  const consumerTypecheck = join(temporaryDirectory, "package-typecheck.ts");
  await writeFile(consumerTypecheck, `
import { Engine, loadTokenSetJSON } from ${JSON.stringify(packageJson.name)};
import { parseTokenSetObject } from ${JSON.stringify(`${packageJson.name}/core/loaders/tokenSetLoader.js`)};
import { MemoryAdapter } from ${JSON.stringify(`${packageJson.name}/core/storage/MemoryAdapter.js`)};
import type { StorageAdapter } from ${JSON.stringify(`${packageJson.name}/core/StorageAdapter.js`)};

const engine: Engine = new Engine();
const adapter: StorageAdapter = new MemoryAdapter();
const parsed = parseTokenSetObject({ tokens: [] });
const loader: typeof loadTokenSetJSON = loadTokenSetJSON;
void engine;
void adapter;
void parsed;
void loader;
`);
  run(join(root, "node_modules", ".bin", "tsc"), [
    "--noEmit",
    "--strict",
    "--target",
    "ES2022",
    "--module",
    "NodeNext",
    "--moduleResolution",
    "NodeNext",
    consumerTypecheck,
  ], temporaryDirectory);

  const smokeModule = join(temporaryDirectory, "package-smoke.mjs");
  await writeFile(smokeModule, `
const packageName = ${JSON.stringify(packageJson.name)};
const pkg = await import(packageName);
if (typeof pkg.Engine !== "function") throw new Error("root import did not export Engine");
if (typeof pkg.loadTokenSetJSON !== "function") throw new Error("root import did not export loadTokenSetJSON");
const loaded = await pkg.loadTokenSetJSON("https://package.test/tokens.json", async () => ({
  ok: true,
  status: 200,
  statusText: "OK",
  json: async () => ({ tokens: [{ id: "package-token" }] }),
}));
if (loaded.tokens[0].id !== "package-token") throw new Error("public token loader failed");
const { MemoryAdapter } = await import(packageName + "/core/storage/MemoryAdapter.js");
const adapter = new MemoryAdapter();
await adapter.save("smoke", "ok");
if ((await adapter.load("smoke")).data !== "ok") throw new Error("MemoryAdapter deep import failed");
let profileCalls = 0;
const profiler = {
  record(_type, fn) { profileCalls++; return fn(); },
  async recordAsync(_type, fn) { profileCalls++; return fn(); },
};
const engine = new pkg.Engine({ profiler });
await engine.dispatch("space:createZone", { name: "package-smoke" });
if (profileCalls < 1) throw new Error("explicit profiler injection was not used");
`);
  run(process.execPath, [smokeModule], temporaryDirectory);

  const cliPath = join(temporaryDirectory, "node_modules", ".bin", "hypertoken");
  const cliOutput = run(cliPath, ["--version"], temporaryDirectory).trim();
  assert(cliOutput === `hypertoken v${packageJson.version}`, `unexpected CLI version output: ${cliOutput}`);

  console.log(`Package smoke passed: ${entries.length} tarball entries; lifecycle pack, offline install, CLI, and isolated TypeScript imports verified.`);
} finally {
  await rm(staleSentinel, { force: true });
  if (temporaryDirectory) await rm(temporaryDirectory, { recursive: true, force: true });
}

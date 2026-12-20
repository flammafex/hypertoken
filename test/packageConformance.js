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

import { deepStrictEqual } from "node:assert/strict";
import { spawn } from "node:child_process";
import { webcrypto } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

// Append to the guide's HTML so Chrome exercises the documented import map
// and the same quick start and compiled game guides as the Node consumer.
const checks = `<script type="module">
try {
  await import("./first-game.mjs");
  const { outcome: hanabi } = await import("./play-hanabi.js");
  const { outcome: poker } = await import("./play-poker.js");
  const { outcome: dilemma } = await import("./play-dilemma.js");
  const { outcome: blackjack } = await import("./play-blackjack.js");
  const { outcome: cuttle } = await import("./play-cuttle.js");
  const api = await import("/browser.js");
  const { runConformance, historical, IndexedDBAdapter } = await import("/suite.mjs");
  if (!globalThis.indexedDB) throw new Error("Chrome has no IndexedDB.");
  // Read the saved game through another connection, not the writing adapter.
  const writer = new IndexedDBAdapter();
  const reader = new IndexedDBAdapter();
  const result = await runConformance(api, {
    save: writer.save.bind(writer), delete: writer.delete.bind(writer),
    load: reader.load.bind(reader), list: reader.list.bind(reader),
  }, historical);
  if ((await reader.list()).length) throw new Error("IndexedDB save survived deletion.");
  const outcome = document.querySelector("#result")?.textContent;
  await fetch("/result", { method: "POST", body: JSON.stringify({ result, outcome, hanabi, poker, dilemma, blackjack, cuttle }) });
} catch (error) {
  await fetch("/result", { method: "POST", body: JSON.stringify({ error: error.stack || String(error) }) });
}
</script>`;

async function inChrome(binary, directory, browserPath, suitePath, quickStart) {
  const files = new Map([
    ["/", quickStart.html + checks], ["/first-game.mjs", quickStart.game],
    ...quickStart.modules,
    ["/browser.js", await readFile(browserPath)], ["/suite.mjs", await readFile(suitePath)],
  ]);
  let complete;
  const report = new Promise(resolve => { complete = resolve; });
  const server = createServer((request, response) => {
    if (request.method === "GET" && files.has(request.url)) {
      response.setHeader("Content-Type", request.url === "/" ? "text/html" : "text/javascript");
      return response.end(files.get(request.url));
    }
    if (request.method !== "POST" || request.url !== "/result") return response.writeHead(404).end();
    let body = "";
    request.setEncoding("utf8");
    request.on("data", chunk => { body += chunk; });
    request.on("end", () => {
      response.end();
      complete(body);
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  // Chrome refuses to start as uid 0. Only the disposable Forgejo Docker job
  // uses container isolation for this loopback-only test.
  const containerRoot = process.env.FORGEJO_ACTIONS === "true" && process.getuid?.() === 0 && existsSync("/.dockerenv");
  const chrome = spawn(binary, [
    "--headless", "--no-first-run", `--user-data-dir=${join(directory, "chrome-profile")}`,
    ...(containerRoot ? ["--no-sandbox"] : []),
    `http://127.0.0.1:${server.address().port}/`,
  ], { stdio: ["ignore", "ignore", "pipe"] });
  let diagnostics = "";
  chrome.stderr.on("data", chunk => { diagnostics = (diagnostics + chunk).slice(-2000); });
  const closed = once(chrome, "close");
  let timer;
  try {
    const body = await Promise.race([
      report,
      closed.then(([code]) => { throw new Error(`Chrome exited early (${code}): ${diagnostics}`); }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Chrome conformance timeout: ${diagnostics}`)), 180_000);
      }),
    ]);
    const { result, outcome, hanabi, poker, dilemma, blackjack, cuttle, error } = JSON.parse(body);
    if (error) throw new Error(error);
    deepStrictEqual(outcome, quickStart.outcome, "Browser quick start disagrees with Node");
    deepStrictEqual(hanabi, quickStart.hanabi, "Browser Hanabi replay disagrees with Node");
    deepStrictEqual(poker, quickStart.poker, "Browser Poker replay disagrees with Node");
    deepStrictEqual(dilemma, quickStart.dilemma, "Browser Prisoner's Dilemma replay disagrees with Node");
    deepStrictEqual(blackjack, quickStart.blackjack, "Browser Blackjack continuation disagrees with Node");
    deepStrictEqual(cuttle, quickStart.cuttle, "Browser Cuttle replay disagrees with Node");
    return result;
  } finally {
    clearTimeout(timer);
    server.close();
    server.closeAllConnections?.();
    if (chrome.pid) {
      chrome.kill();
      const force = setTimeout(() => chrome.kill("SIGKILL"), 5000);
      await closed;
      clearTimeout(force);
    }
  }
}

export async function checkPackageConformance(directory, name, quickStart, chrome) {
  // Bundle only the test and storage adapter. Load the installed /browser file
  // verbatim, so a bundler cannot repair missing imports in the shipped module.
  const resolve = createRequire(join(directory, "package.json")).resolve;
  const suitePath = join(directory, "suite.mjs");
  const browserPath = resolve(`${name}/browser`);
  const fixture = file => JSON.stringify(fileURLToPath(new URL(file, import.meta.url)));
  await build({
    stdin: {
      contents: `
        export { runConformance } from ${fixture("./gameConformance.ts")};
        export { default as historical } from ${fixture("./fixtures/draw-v2.json")};
        export { IndexedDBAdapter } from "${name}/storage/indexeddb";
      `,
      resolveDir: directory,
    },
    bundle: true, platform: "browser", format: "esm", outfile: suitePath,
  });
  const { runConformance, historical } = await import(pathToFileURL(suitePath));
  const api = await import(pathToFileURL(resolve(name)));
  const { MemoryAdapter } = await import(pathToFileURL(resolve(`${name}/storage`)));
  const expected = await runConformance(api, new MemoryAdapter(), historical);
  globalThis.crypto ??= webcrypto;
  const actual = chrome === null
    ? await runConformance(await import(pathToFileURL(browserPath)), new MemoryAdapter(), historical)
    : await inChrome(chrome, directory, browserPath, suitePath, quickStart);
  deepStrictEqual(actual, expected);
  const { count, totalDecisions } = actual.batch.summary;
  console.log(`Package conformance passed: Node and /browser (${chrome ? "Chrome + IndexedDB" : "Node-only smoke, memory"}), ` +
    `${count} cases, ${totalDecisions} accepted decisions per backend and retention mode.`);
}

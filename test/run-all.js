#!/usr/bin/env node
/**
 * run-all.js — Run every test file, keep going past failures, and print a
 * per-category pass/fail summary. Exits nonzero only if any file failed.
 *
 * Mirrors the invocation conventions in package.json exactly:
 *   - every test/ file runs via `node --loader ./test/ts-esm-loader.js test/<file>`
 *   - testIntegration.js (repo root) runs via plain `node testIntegration.js`
 *
 * Usage:
 *   node test/run-all.js                 # default set (mirrors `npm run test`)
 *   node test/run-all.js --all           # default + extended suites
 *   node test/run-all.js --only <cat>    # run a single category
 *   node test/run-all.js --filter <sub>  # only categories/files whose name contains <sub>
 *   node test/run-all.js --list          # print the mapping without running
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const DEFAULT_TIMEOUT_MS = 120_000;

// Default set — the sequential functional release gate.
const CATEGORIES = {
  unit: [
    { file: 'testCore.js' },
    { file: 'testEngine.js' },
    { file: 'testExporters.js' },
    { file: 'testContainerShuffleMerge.ts' },
    { file: 'testContainerMetadata.ts' },
  ],
  'engine-components': [
    { file: 'testScript.ts' },
    { file: 'testAgent.ts' },
    { file: 'testPolicy.ts' },
    { file: 'testDispatchLifecycle.ts' },
    { file: 'testGameDefinition.ts' },
    { file: 'testGameIntegrity.ts' },
    { file: 'testGameRandom.ts' },
    { file: 'testGameReplay.ts' },
    { file: 'testGameReplayDebugger.ts' },
    { file: 'testGameSimulation.ts' },
    { file: 'testSimulationBatch.ts' },
    { file: 'testPlayerObservations.ts' },
    { file: 'testPlayerAdapters.ts' },
  ],
  'core-components': [
    { file: 'testCrypto.ts' },
    { file: 'testRandom.ts' },
    { file: 'testProxyLeaks.ts' },
  ],
  conformance: [
    { file: 'testGameConformance.ts', timeoutMs: 180_000 },
    { file: 'testGameEpisodes.ts', timeoutMs: 180_000 },
    { file: 'testModel.ts' },
    { file: 'testLiarsDice.ts' },
    { file: 'testCoup.ts' },
    { file: 'testHanabi.ts' },
    { file: 'testPoker.ts' },
    { file: 'testPokerBot.ts', timeoutMs: 180_000 },
    { file: 'testPrisonersDilemma.ts' },
  ],
  safety: [
    { file: 'testDispatchOutcomes.ts' },
    { file: 'testAuthoritativeProjection.ts' },
    { file: 'testEchoLoop.ts' },
    { file: 'testEmitIsolation.ts' },
    { file: 'testFork.ts' },
    { file: 'testRecursionGuards.ts' },
    { file: 'testCheckpointAttestation.ts' },
  ],
  state: [
    { file: 'testPersistence.ts' },
    { file: 'testAutoSave.ts' },
    { file: 'testSnapshot.ts' },
    { file: 'testUndo.ts' },
    { file: 'testSourceMerge.ts' },
    { file: 'testSpaceMove.ts' },
    { file: 'testDrawOrdering.ts' },
  ],
  network: [
    { file: 'testSync.ts' },
    { file: 'testRuleSync.ts' },
    { file: 'testSyncSpike.ts' },
    { file: 'testSyncHardening.ts' },
    { file: 'testSyncBoundary.ts' },
    { file: 'testRoomMultiplexing.ts' },
    { file: 'testWebRTC.ts' },
    { file: 'testCuttleE2EWebRTC.ts' },
    { file: 'testRelayAdmission.ts' },
  ],
  cuttle: [
    { file: 'testCuttle.ts' },
    { file: 'testCuttleSync.ts' },
    { file: 'testCuttleCrypto.ts' },
    { file: 'testCuttleHardening.ts' },
    { file: 'testCuttleAuthoritative.ts' },
    { file: 'testCuttlePrivacy.ts' },
  ],
  integration: [
    { file: 'testIntegration.js', integration: true },
    { file: 'testBlackjackIntegration.ts' },
    { file: 'testBlackjackChipStack.js' },
    { file: 'testBlackjackServer.ts' },
  ],
  loaders: [
    { file: 'testTokenSetLoader.ts' },
  ],
  mcp: [
    { file: 'testMcpSessionLifecycle.ts' },
  ],
  rl: [
    { file: 'testRLInterfaces.ts' },
    { file: 'testRLBridge.ts' },
  ],
};

// Additional functional coverage — included by --all. Stress is intentionally
// not part of the default release gate.
const EXTENDED = {
  batch: [{ file: 'testBatchActions.ts' }],
  stress: [{ file: 'stressTest.ts', timeoutMs: 300_000 }],
};

function parseArgs(argv) {
  const opts = { all: false, list: false, filter: null, only: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--all') opts.all = true;
    else if (arg === '--list') opts.list = true;
    else if (arg === '--filter') opts.filter = argv[++i] ?? null;
    else if (arg === '--only') opts.only = argv[++i] ?? null;
    else {
      console.error(`Unknown argument: ${arg}`);
      process.exit(2);
    }
  }
  return opts;
}

// Build the ordered list of { category, file, integration } entries.
function buildEntries(opts) {
  const map = { ...CATEGORIES };
  if (opts.all) {
    for (const [cat, files] of Object.entries(EXTENDED)) {
      map[cat] = files;
    }
  }

  let entries = [];
  for (const [category, files] of Object.entries(map)) {
    for (const f of files) {
      entries.push({
        category,
        file: f.file,
        integration: !!f.integration,
        optional: !!f.optional,
        timeoutMs: f.timeoutMs,
      });
    }
  }

  if (opts.only) {
    const wanted = new Set(opts.only.split(',').map((s) => s.trim()));
    entries = entries.filter((e) => wanted.has(e.category));
  } else if (opts.filter) {
    const sub = opts.filter.toLowerCase();
    entries = entries.filter(
      (e) => e.category.toLowerCase().includes(sub) || e.file.toLowerCase().includes(sub),
    );
  }

  entries = entries.filter(
    (e) => !e.optional || existsSync(path.join(ROOT, 'test', e.file)),
  );

  const seen = new Set();
  for (const entry of entries) {
    if (seen.has(entry.file)) {
      throw new Error(`Test file registered more than once: ${entry.file}`);
    }
    seen.add(entry.file);
  }

  return entries;
}

function printList(entries) {
  const byCat = new Map();
  for (const e of entries) {
    if (!byCat.has(e.category)) byCat.set(e.category, []);
    byCat.get(e.category).push(e);
  }
  for (const [category, list] of byCat) {
    console.log(`[${category}]`);
    for (const e of list) {
      const { cmd, args } = buildCommand(e);
      console.log(`  ${cmd} ${args.join(' ')}`);
    }
  }
}

function buildCommand(e) {
  if (e.integration) {
    return { cmd: 'node', args: ['testIntegration.js'] };
  }
  if (e.file === 'testWebRTC.ts') {
    return {
      cmd: 'node',
      args: [
        '--import',
        './test/webrtc-test-shim.js',
        '--loader',
        './test/ts-esm-loader.js',
        `test/${e.file}`,
      ],
    };
  }
  return {
    cmd: 'node',
    args: ['--loader', './test/ts-esm-loader.js', `test/${e.file}`],
  };
}

// Run one file sequentially. Resolves { ok, timedOut, code, durationMs }.
function runFile(e) {
  return new Promise((resolve) => {
    const { cmd, args } = buildCommand(e);
    const label = `[${e.category}] ${e.file}`;
    const start = Date.now();
    let timedOut = false;
    const timeoutMs = e.timeoutMs ?? (
      e.category === 'cuttle'
        ? 300_000
        : e.category === 'network' || e.category === 'integration'
          ? 180_000
          : DEFAULT_TIMEOUT_MS
    );

    const child = spawn(cmd, args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });

    const prefix = (stream, chunk) => {
      const text = chunk.toString();
      for (const line of text.split('\n')) {
        if (line.length) console.log(`${label} ${line}`);
      }
    };
    child.stdout.on('data', (d) => prefix('stdout', d));
    child.stderr.on('data', (d) => prefix('stderr', d));

    const timer = setTimeout(() => {
      timedOut = true;
      console.log(`${label} TIMED OUT after ${timeoutMs / 1000}s — killing`);
      child.kill('SIGKILL');
    }, timeoutMs);

    child.on('error', (err) => {
      clearTimeout(timer);
      console.log(`${label} failed to start: ${err.message}`);
      resolve({ ok: false, timedOut, code: null, durationMs: Date.now() - start });
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      const ok = !timedOut && code === 0;
      resolve({ ok, timedOut, code, durationMs: Date.now() - start });
    });
  });
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const entries = buildEntries(opts);

  if (entries.length === 0) {
    console.error('No test files matched.');
    process.exit(2);
  }

  if (opts.list) {
    printList(entries);
    return;
  }

  console.log(`Running ${entries.length} test file(s) sequentially...\n`);

  const results = [];
  for (const e of entries) {
    const r = await runFile(e);
    results.push({ ...e, ...r });
  }

  // Summary table
  console.log('\n' + '='.repeat(60));
  console.log('SUMMARY');
  console.log('='.repeat(60));
  const pad = (s, n) => String(s).padEnd(n);
  console.log(`${pad('CATEGORY', 22)}${pad('FILE', 30)}${pad('RESULT', 8)}DURATION`);
  console.log('-'.repeat(60));
  for (const r of results) {
    const status = r.ok ? 'PASS' : 'FAIL';
    const dur = `${(r.durationMs / 1000).toFixed(1)}s`;
    console.log(`${pad(r.category, 22)}${pad(r.file, 30)}${pad(status, 8)}${dur}`);
  }
  console.log('-'.repeat(60));

  const passed = results.filter((r) => r.ok).length;
  const failed = results.length - passed;
  console.log(`${passed} passed, ${failed} failed`);
  console.log('='.repeat(60));

  process.exitCode = failed > 0 ? 1 : 0;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

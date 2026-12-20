# Testing Guide

This guide covers the HyperToken repository. To test your own game against
the installed package, start with [Test and debug a game](testing-games.md).

## Quick Start

```bash
# Fast verification (~10 seconds)
npm run test:quick

# Full test suite (~2 minutes)
npm run test
```

## Test Commands Reference

### By Speed

| Command | Time | What it tests |
|---------|------|---------------|
| `npm run test:quick` | ~10s | Core + Engine basics |
| `npm run test:unit` | ~30s | Core, Engine and exporters |
| `npm run test` | ~2min | Default functional suite, including game conformance |

### By Category

#### Core Tests
```bash
npm run test:core          # Token, Stack, Space, Chronicle
npm run test:crypto        # Cryptographic utilities
npm run test:random        # Random number generation
```

#### Engine Tests
```bash
npm run test:engine        # Engine dispatch, actions
npm run test:batch         # Batch token operations and Space round trips
npm run test:script        # Script execution
npm run test:agent         # Masked inference and replicated agent records
npm run test:policy        # Observer priority, isolation and reactive queues
```

#### Simulation and verified replay
```bash
node test/run-all.js --filter GameIntegrity # Data, atomicity, observer and lifecycle regressions
node test/run-all.js --filter GameEpisodes  # Memory/document parity across all seven games
node test/run-all.js --filter Simulation  # Single matches, batches and interrupted games
node test/run-all.js --filter GameReplay  # Record verification, replay debugger and branches
node test/run-all.js --only conformance   # Fixed v2 replay, 1,000 seeded cases and reference games
node test/run-all.js --filter LiarsDice   # Liar's Dice conformance
node test/run-all.js --filter Coup        # Coup conformance
node test/run-all.js --filter Hanabi      # Hanabi conformance
node test/run-all.js --filter Poker       # Poker reference and bot suites
npm run test:liars-dice                   # Reveal and privacy stress checks, 420 seeded bot games
npm run test:coup                         # Challenge and block regressions, 200 seeded bot games
npm run test:poker                        # Betting, privacy and 960 recorded bot hands
npm run test:pd                           # Sealed choices, 64 parallel episodes and 91 tournament matches
node test/run-all.js --only cuttle         # Four variants, AEC, rooms and retained sync helpers
npm run test:cuttle:privacy                # Real WebSocket connections, stale menus and rematches
CHROME_BIN=chromium npm run release:check  # Strict types, full suite and isolated Node + Chrome consumer
```

The batch tests reproduce a failing case by its absolute index. They compare
the accepted prefix and completed record across a debugger fork, a persisted
simulation, and a match played through the human, MCP and RL adapters.

#### Game conformance

`npm run test` runs `test/gameConformance.ts` against the source API.
The same checks run against the installed Node and browser modules in
`npm run test:package`. The package check compares every case, the recorded
window and the recovered game across runtimes.

- `test/fixtures/draw-v2.json` was recorded with `5f437e3` (0.8), game
  `consolidated-draw` version 1, seed `0`, option `secret: "legacy-deal"`.
  A, B and C take turns for nine draws, alternating slots 0 and 1. Keep this
  fixture independent of the code under test. A changed position, cursor,
  observation fingerprint or rule trace must fail at the altered decision.
- Batch seed `0xffffffff`, indices 0–999, budget 9: both backends with
  recording off and `record: "unfinished"` must agree on 8,986 accepted decisions, 996 finishes
  (47 draws), and one failure, rejection, stall and limit at indices 417–420.
  The suite reruns 413–422 with full records and verifies each replay.
- Case 417 fails on B's turn after four decisions. Rerunning it alone must
  reproduce the prefix. Take the memory match's record into a document
  debugger. A fork, snapshot, save/resume and compaction must preserve
  that prefix. A fresh simulation and the three player adapters
  then complete the same five moves without exposing host data to players.

#### Reference games

`npm run test:rl` checks the actual match bound on successive resets of all
eight reference environments: memory by default, with explicit `memory` and
`document` overrides. It compares vectorized Poker across backends after
auto-reset. `npm run test:rl:bridge` exercises the AEC environments over
WebSocket, including a document override and rejection of invalid backends.

`test/testLiarsDice.ts`, `test/testCoup.ts`, `test/testHanabi.ts`,
`test/testPoker.ts`, `test/testPokerBot.ts`, `test/testPrisonersDilemma.ts`,
`test/testBlackjackIntegration.ts` and `test/testCuttle.ts` run in the default suite
and again against an isolated package installation. Compare mismatches
to the historical revision `f539ba7` rather than regenerating fixtures
with the new rules.

`test/referenceGame.ts` hashes sorted-key JSON with SHA-256 and keeps the
first 20 hex digits. Array order matters. Fixtures cover seat views,
ordered action IDs, numeric observations and masks, plus the AEC actor,
rewards, infos and terminations, before each move and at game end.

- `test/fixtures/liarsDice09.ts` pins rolls, actors, winners and frame
  hashes for seeds 24 and 61. Three mixed-style bot games pin every choice.
- `test/fixtures/coup09.ts` includes the host position in each frame hash,
  including the deck. Seeds 7 and 1 exercise both exchange sizes, challenges,
  blocks, elimination, refunds and a forced coup. The new `claimWindow` and
  `recentClaims` fields replace a separate browser log and are excluded from
  the 0.9 comparison. `npm run test:coup` checks five more hashes, one per
  table size, covering the ordered `[seat, action]` pairs and winners of
  40 bot games each.
- `test/fixtures/hanabi09.ts` hashes the host position, including the deck,
  before every move and at the end. Three games cover three, four and five
  players and end on lives, deck exhaustion and a perfect 25. The perfect
  game also checks that a single RL seat collects teammates' points.
- `test/fixtures/poker09.ts` covers 240 AEC hands (seeds 0–39 across six
  configurations), 360 bot hands with carried stacks and 600 hands against
  the former terminal policy with seats swapped. The bot tests compare both
  seats' views, action costs and decisions across the 360 hands, verify the
  600 chip deltas and replay all 960 hands. Shaped episodes compare the
  historical observations, masks and outcomes separately from the corrected
  reward. Seed 0 checks the fold bonus against the price before settlement.
- `test/fixtures/prisonersDilemma09.ts` covers 64 parallel episodes, including
  signed, fractional and all-zero payoffs. Seeds 0–15 run four configurations
  for 1,072 rounds in total. The original tournament and CLI mock engine
  provided the expected standings and 9,100 ordered choices across 91 pairs
  of strategies. For reproducibility, the archived strategies' `Math.random`
  calls used the 0.9 simulator's per-name streams, agent seed `42 + matchIndex`.
- `test/fixtures/blackjack09.ts` groups eight episode hashes per digest.
  The original terminal game dealt seeds 0–63 with a bankroll of 1,000
  and a bet of 15. Seeds 0–47 used one deck, the rest six. Compare both
  hands in draw order, immediate settlement, outcome and closing balance
  after standing. The new table declines an explicit insurance offer first.
  One-deck Gym and two-seat AEC each ran seeds 0–79. Sample legal slots
  with `mulberry32(seed + 100)` in ascending slot order. Gym compares
  every observation, mask, action and step result. Sixteen more Gym traces
  prioritize insurance, split, double, then stand. AEC switches to European
  rules at seed 48. Compare actor, both observations and masks, action,
  rewards and terminations each step, then both terminal `last()` frames.
  Forced shoes separately check natural timing, split-ace limits, side
  payouts, exhausted shoes and the privacy of the hole card and wallets.
- `test/fixtures/cuttle09.ts` covers seeds 0–15 in each of four variants.
  Copy each position and each seat's visible cards, scores, goals and
  ordered commands immediately, before any hand changes. Keep the first
  occurrence of repeated Jack transfers, as the original AEC did. Select
  the first seat with a non-peek move and sample its entire menu with
  `mulberry32(seed + 100)`. The 64 games cover 627 classic, 690 standard,
  472 cutthroat and 1,169 team decisions. In team seed 2, frames 7 and 8,
  the test checks that seat 1 controls nine points after a second Jack
  leaves. Only then does it substitute the archived controller `-1` and
  score for the hash comparison. The archive is unchanged.
  Sixteen classic AEC episodes cover 736 decisions. Sample ascending legal
  slots with the same seed offset. Compare the actor, both feature vectors,
  masks, action, rewards, terminations and infos, then final observations.
  Check public `lastAction` for private Seven cards separately.

`node test/run-all.js --filter blackjack` also exercises chip commands and
the two-terminal WebSocket host. The server test selects distinct chairs,
submits stale choices and verifies each wallet after the first settlement.

`test/testCuttleAuthoritative.ts` forces failed commits and deals, checks
host-only deck permutations and verifies room cleanup. `test/testCuttlePrivacy.ts`
exercises real connections: inspect broadcasts, direct replies and history
for hidden hands, Sevens and Royal responders. Also check two discards in
one turn, a disconnect during room creation, duplicate decisions, replacement
seats and simultaneous rematch votes. Retired snapshot tests use
`test/fixtures/cuttleSnapshots.js` only on test-local Engines.

The suites compare the same challenge, private exchange, hint, bet or sealed choice after a
fork, snapshot restore, storage resume and verified replay. `npm run test:rl`
checks `SessionAEC` selection, per-step rewards, unchanged waiting seats,
info transitions with and without intermediate reads, reset and cleanup.
It checks `SessionGym` with an independent counter game: sparse slots,
invalid moves, setup-terminal rewards, wrong actors and cleanup. It also
checks `SessionParallel` against a three-seat auction with sparse
action IDs, invalid joint actions, private bids and a broken settlement rule.
`npm run test:rl:bridge` exercises discovery before reset, private
features, action masks, shared rewards and terminal rewards over WebSocket. See the
[migration steps](api/migration.md#port-one-game-at-a-time).

#### Network Tests
```bash
npm run test:sync          # CRDT synchronization
npm run test:rule-sync     # Rule engine sync
npm run test:network       # All network tests
```

#### Stress Tests
```bash
npm run test:stress        # CRDT document growth & HistoryManager memory
```

The stress run checks 500 draw/place pairs on one document. It fails on a
dispatch error, a missing or duplicated card, or a broken five-checkpoint
retention limit. Timing, heap use and base64 sizes are diagnostic only.

#### Integration
```bash
npm run test:integration   # End-to-end tests
npm run test:package -- --node-only  # Local smoke test in an isolated directory
CHROME_BIN=chromium npm run test:package  # Include a real browser and IndexedDB
```

The package check seeds dependency resolution from `package-lock.json` so
it works offline after `npm ci` with a fresh cache. The temporary ESM
consumer installs only the tarball and its runtime dependencies, with
install scripts disabled. It checks the public export list and blocked deep paths, compiles positive
and negative TypeScript examples with NodeNext and Bundler resolution,
checks that a consumer can re-export a game and adapter in its own declarations,
and checks the CLI version and all three subcommands' help. It matches all
81 installed action names against the [action reference](action-reference/index.md).
It also bundles a browser consumer without custom aliases
and exchanges a replay and save with the Node.js entry point.

`test/packageGuides.js` extracts the JavaScript and TypeScript blocks from
the README, [quick start](quick-start.md), [TypeScript tutorial](examples/custom-game.md), [modeling guide](api/model.md),
[Liar’s Dice](examples/liars-dice.md), [Coup](examples/coup.md), [Hanabi](examples/hanabi.md), [Poker](examples/poker.md),
[Prisoner’s Dilemma](examples/prisoners-dilemma.md), [Blackjack](examples/blackjack.md), [Cuttle](examples/cuttle.md),
[replay](concepts/deterministic-replay.md), [testing](testing-games.md) and
[MCP](ai/mcp.md) guides. It compiles the TypeScript in strict NodeNext mode
and runs the programs against the offline installation. A real stdio client
observes Bo's hand, submits a bid and checks the winner. A second client
plays Cuttle through the installed CLI and retries a stale menu. All seven reference games
and their conformance tests are copied into the consumer as TypeScript, without
the checkout's `tsconfig.json` paths, source loader or other examples.

When editing these pages, put `// filename.ts` or `// filename.mjs` on the
first line of each program block. Use `// filename.ts (continued)` to append
to an existing file. Keep imports in the snippets and add the expected
outcome for a new program to the guide check.

The unflagged package check and `release:check` require `CHROME_BIN`.
Set it to the Chrome or Chromium executable, including the full path when
necessary. A missing path or wrong executable fails before packaging.

```bash
CHROME_BIN=chromium npm run test:package
# macOS, including the full functional suite:
CHROME_BIN="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" npm run release:check
```

This serves the installed module unchanged on a temporary loopback port and
launches headless Chrome with a fresh profile. It checks the [browser quick
start](browser/index.md#run-the-quick-start-in-a-browser) and the compiled
[Hanabi](examples/hanabi.md#follow-a-hint-through-a-draw),
[Poker](examples/poker.md#follow-a-short-all-in-call),
[Prisoner’s Dilemma](examples/prisoners-dilemma.md#follow-a-sealed-choice),
[Blackjack](examples/blackjack.md#carry-a-bankroll-across-rounds) and
[Cuttle](examples/cuttle.md#follow-a-private-seven) guides against Node's
results and runs conformance with IndexedDB. The game is saved and resumed
through separate adapter connections. Early exit, timeout, failed deletion
or a mismatch fails the check. Only `npm run test:package -- --node-only`
selects Node and memory storage for `/browser`. This local smoke test is
rejected in CI and does not print a verified release artifact digest.

### Composite Commands

```bash
npm run test:unit              # core + engine + exporters
npm run test:engine-components # scripts, decision agents, action observers
npm run test:core-components   # crypto + random
```

## Running Individual Tests

Use the repository's loader for source tests, including JavaScript tests
whose `.js` imports resolve to TypeScript:

```bash
node --loader ./test/ts-esm-loader.js test/testEngine.js
node --loader ./test/ts-esm-loader.js test/testGameDefinition.ts
```

## Writing Tests

### Basic Structure

```javascript
// test/testMyFeature.js

import { Engine } from '../engine/Engine.js';
import { Stack } from '../core/Stack.js';
import { Chronicle } from '../core/Chronicle.js';

// Test helpers
let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`✓ ${name}`);
  } catch (err) {
    failed++;
    console.error(`✗ ${name}`);
    console.error(`  ${err.message}`);
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

// Tests
await test('Shuffle preserves every card', () => {
  const session = new Chronicle();
  const cards = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const stack = new Stack(session, cards);

  stack.shuffle(42);  // Seeded for reproducibility

  const ids = stack.tokens.map(card => card.id).sort();
  assert(ids.join(',') === 'a,b,c', 'Cards changed during shuffle');
});

await test('Engine dispatches actions', async () => {
  const session = new Chronicle();
  const stack = new Stack(session, [{ id: 'card1' }]);
  const engine = new Engine({ stack });

  try {
    const [card] = await engine.dispatch('stack:draw');
    assert(card.id === 'card1', 'Should draw correct card');
  } finally {
    await engine.shutdown();
  }
});

// Summary
console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
```

### Testing Async Code

Await both `fn()` in the helper and each `test(...)` before printing the
summary. Otherwise a rejected promise can arrive after the test reports
success. Place additional tests before the summary. For post-commit rule
effects, wait for `await match.whenIdle()` before asserting the result.

### Testing Events

```javascript
await test('emits events on draw', () => {
  const session = new Chronicle();
  const stack = new Stack(session, [{ id: 'a' }]);

  let emitted = false;
  stack.on('draw', () => { emitted = true; });

  stack.draw();

  assert(emitted, 'Should emit draw event');
});
```

### Testing CRDT State

```javascript
await test('CRDT state updates correctly', () => {
  const session = new Chronicle();
  const stack = new Stack(session, [{ id: 'a' }, { id: 'b' }]);

  stack.draw();

  assert(session.state.stack.stack.length === 1, 'Stack should have 1 card');
  assert(session.state.stack.drawn.length === 1, 'Drawn should have 1 card');
});
```

### Testing with Seeds

Use seeds for reproducible random behavior:

```javascript
await test('shuffle is reproducible with seed', () => {
  const session1 = new Chronicle();
  const session2 = new Chronicle();
  const cards = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];

  const stack1 = new Stack(session1, cards);
  const stack2 = new Stack(session2, cards);

  stack1.shuffle(12345);
  stack2.shuffle(12345);

  const order1 = stack1.tokens.map(t => t.id).join(',');
  const order2 = stack2.tokens.map(t => t.id).join(',');

  assert(order1 === order2, 'Same seed should produce same order');
});
```

## Benchmarks

Run the benchmarks separately from the functional suite, on an idle machine. The suite has no speed budget. For methodology and recorded results, see [test/BENCHMARKS.md](../test/BENCHMARKS.md).

```bash
node --expose-gc --loader ./test/ts-esm-loader.js test/benchmarkReferenceGames.ts --profile
node --loader ./test/ts-esm-loader.js test/benchmarkGames.ts
npm run benchmark              # Performance benchmarks
npm run benchmark:memory       # Memory usage
npm run benchmark:chronicle    # CRDT operations
npm run benchmark:all          # The three lower-level suites above
```

## Test File Locations

```
test/
├── testCore.js           # Stack, Space, Token basics
├── testEngine.js         # Engine dispatch
├── testAgent.ts          # Masked inference and replicated agent records
├── testPolicy.ts         # Local action observers
├── testModel.ts          # Deterministic JSON modeling and replay
├── testSync.ts           # Network sync
├── benchmarks.ts         # Performance tests
└── ts-esm-loader.js      # TypeScript ESM loader
```

## Release candidate verification

On pushes and pull requests, `.forgejo/workflows/ci.yml` runs `npm ci`,
installs Chromium and runs `CHROME_BIN=chromium npm run release:check`.
The `ubuntu-latest` runner label needs a Docker runner that can start the
`node:20-bookworm` job container. When running as root in that disposable
Forgejo container, the headless browser relies on container isolation
instead of Chrome's sandbox.
The [1.0 contracts](api/contracts.md) define the surfaces this gate qualifies.
For a candidate, start in a clean checkout with a new npm cache, Chrome or
Chromium, and the dependencies from `requirements-docs.txt`:

```bash
export npm_config_cache="$(mktemp -d)"
npm ci
CHROME_BIN=chromium npm run release:check
npm run test:stress
python3 -m mkdocs build --strict
```

Require zero failures and the `Chrome + IndexedDB` conformance result.
Record the revision, runtime versions and the `Verified` line with the
tested tarball's SHA-512 digest. The package check removes the temporary
consumer and tarball on exit. Treat a different digest as a new artifact.

Run the [paired game comparison](../test/BENCHMARKS.md#game-api-comparison)
and [seven-game comparison](../test/BENCHMARKS.md#phase-9-qualification-procedure)
separately on an idle machine. Use `c8e3c4a` for the Phase 8.5 control.
Resolve any semantic mismatch or confirmed regression before accepting
the candidate.

## Debugging Tests

```bash
# Run with Node inspector
node --inspect --loader ./test/ts-esm-loader.js test/testCore.js
```

In the test itself:

```javascript
const engine = new Engine({ stack });
engine.debug = true;  // Enables verbose logging
```

## Common Issues

### "Cannot find module"
For package-name imports in a checkout, run `npm run build`. For source
tests, use the loader as shown [above](#running-individual-tests). Check the
[allowed package paths](api/index.md#package-imports) if a deep import fails.

### TypeScript Errors
The loader runs the tests. Check types separately:
```bash
npx tsc --noEmit
```

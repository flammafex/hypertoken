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
  reproduce the prefix. Take the memory episode's record into a document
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

Run the [game benchmarks](../test/BENCHMARKS.md#game-api-comparison) separately
on an idle machine. They verify the workload before reporting timings and
can compare against a second checkout. The functional suite has no speed budget.

```bash
node --expose-gc --loader ./test/ts-esm-loader.js test/benchmarkReferenceGames.ts --profile
node --loader ./test/ts-esm-loader.js test/benchmarkGames.ts
npm run benchmark              # Performance benchmarks
npm run benchmark:memory       # Memory usage
npm run benchmark:chronicle    # CRDT operations
npm run benchmark:all          # The three lower-level suites above
```

### Seven-game baseline

The [reference benchmark](../test/BENCHMARKS.md#reference-game-baseline) ran
against an archive of Phase 7 tree `f723f7b17337a72a75f1af7889e48a7fc541bd73`
with Automerge 3.5.0, Node.js 26.14.0, macOS arm64 and an Apple M2. Each mode
followed the same **4,536 decisions in 684 matches** per round. These are local
medians over five rounds. The earlier migration comparisons below used their
own policies and run lengths, so use this baseline for future framework changes.

#### Time and throughput

Times are milliseconds per complete match, including creation and cleanup.
The last two columns count individual decisions per second. A parallel step
in Prisoner’s Dilemma submits **two** decisions.

| Game | Matches | Decisions | Checked | Simulate | Record | Replay | Train | Sim/s | Train/s |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Liar’s Dice, 2 seats × 5 dice | 16 | 457 | 2.607 | 3.310 | 7.530 | 6.757 | 4.668 | 8,630 | 6,119 |
| Coup, 3 seats | 24 | 690 | 3.180 | 3.722 | 9.179 | 8.584 | 5.571 | 7,724 | 5,160 |
| Hanabi, 3 seats | 24 | 443 | 4.900 | 5.771 | 13.042 | 12.313 | 8.066 | 3,198 | 2,288 |
| Poker, basic heads-up hand | 400 | 1,173 | 0.571 | 0.645 | 1.274 | 1.214 | 0.819 | 4,544 | 3,581 |
| Prisoner’s Dilemma, 100 rounds | 4 | 800 | 14.264 | 16.561 | 37.584 | 36.089 | 17.457 | 12,077 | 11,457 |
| Blackjack, one-deck Gym round | 200 | 237 | 0.379 | 0.413 | 0.742 | 0.684 | 0.470 | 2,869 | 2,520 |
| Cuttle, classic | 16 | 736 | 12.297 | 13.978 | 28.820 | 27.526 | 18.343 | 3,291 | 2,508 |

Simulation added 9–27% to checked play. Recording with export cost 1.80–2.47×
as much as plain simulation; export itself was under 2% of recorded time in
every game. Verified replay cost 1.81–2.70× as much as checked play. The CPU
profiles attributed 19–29% of recorded samples and 20–33% of replay samples
to canonical JSON encoding and fingerprinting combined.

#### Lifecycle and memory

Create and close are from checked play. Reset is from training (`SessionAEC`,
`SessionParallel` or `SessionGym`). The paired columns show recording **off / on**.
Heap is the estimated JS heap per live, finished match. It excludes native and
Wasm allocations and does not measure peak process memory. Saves are binary
Chronicle documents; records are portable JSON.

| Game | Create ms | Close µs | Reset ms | Heap KiB | Save bytes | Record bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Liar’s Dice | 0.298 | 1.63 | 0.447 | 37.9 / 53.0 | 1,426 / 2,548 | 5,437 |
| Coup | 0.337 | 1.67 | 0.458 | 46.1 / 57.7 | 1,832 / 3,007 | 5,083 |
| Hanabi | 0.510 | 1.95 | 0.727 | 41.9 / 54.4 | 2,117 / 2,986 | 3,970 |
| Poker | 0.283 | 0.71 | 0.349 | 19.6 / 23.8 | 1,076 / 1,370 | 740 |
| Prisoner’s Dilemma | 0.443 | 2.99 | 0.527 | 194.0 / 268.5 | 2,716 / 7,854 | 31,966 |
| Blackjack | 0.277 | 0.69 | 0.311 | 17.1 / 20.9 | 1,028 / 1,279 | 551 |
| Cuttle | 0.632 | 3.57 | 0.749 | 70.5 / 85.5 | 3,678 / 5,394 | 7,943 |

Reset took 66% of training time in Blackjack and 43% in Poker, compared with
3–10% in the other five games. Those short episodes average only 1.19 and
2.93 decisions respectively. Teardown was under 1% in all seven.

#### Training CPU samples

Each row gives percentages of that game's training samples. The first three
columns describe **operations**. The last four describe **callers** and overlap
with the operations. For example, the snapshots of seat views and legal moves
are included in both Snapshots and Observations. Selected columns omit other
work such as setup, position encoding/decoding, history saves and GC.

| Game | Snapshots | Automerge/Wasm | Canonical JSON | Observations | Chronicle change | Moves/rules | Adapters |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Liar’s Dice | 51.7 | 25.0 | 2.3 | 46.4 | 21.6 | 1.4 | 9.1 |
| Coup | 41.1 | 25.9 | 4.2 | 34.9 | 22.1 | 1.8 | 10.8 |
| Hanabi | 54.0 | 17.2 | 6.2 | 34.6 | 14.4 | 1.6 | 9.8 |
| Poker | 35.3 | 40.6 | 3.7 | 21.3 | 28.7 | 2.8 | 6.3 |
| Prisoner’s Dilemma | 31.4 | 44.9 | 3.4 | 17.2 | 34.9 | 2.1 | 5.8 |
| Blackjack | 24.7 | 53.9 | 2.4 | 16.5 | 34.1 | 2.6 | 4.4 |
| Cuttle | 45.8 | 16.6 | 7.1 | 27.1 | 13.6 | 8.8 | 10.6 |

The inspector collected 93,729 samples across 35 game/mode pairs. The median
game spent 41% of training samples validating, copying and freezing JSON in
`engine/gameData.ts`. Within that operation, 46–82% of samples came from
observations. Named reward callbacks accounted for less than 1% of training
samples in each game. In unrecorded simulation, snapshot work ranged from
19–54% and Automerge/Wasm from 22–61%. Document costs varied substantially:
periodic history saves alone took 6.6% of Prisoner’s Dilemma training samples.

Adapters accounted for 56–83% of observation samples during training.
`SessionAEC` reads frames, `indexedAdapter` rechecks the selected menu, and
`game:play` checks legality. The baseline ran the projection for each of
those checks, even at the same position.

### Shared execution comparison

Phase 8.3 measured four cumulative changes to the shared execution path:

1. Share validated roster, status and seat projections within one document
   revision. Public reads stay detached, and adapters still check the live menu.
2. Reuse a validated, ordered position when it matches the committed bytes.
   A loaded document still goes through decoding and validation.
3. Initialize the space, loop and game metadata together. Reuse the checked
   setup position for the initial `game:setPosition` dispatch.
4. Encode the position once for both storage and recording. Compute the same
   v2 FNV-1a fingerprint with two 32-bit words instead of a BigInt per byte.
   `testGameReplay.ts` pins a multibyte UTF-8 case from the Phase 7 archive
   alongside the existing `draw-v2.json` conformance fixture.

For cache regressions, run `node test/run-all.js --filter Player` and
`node test/run-all.js --filter Game`. They cover private turns, detached
nested values, stale menus, reentrant position replacement, fork/merge,
compaction and independent verification after restore.

#### Matched timing and memory

The control used the Phase 7 runtime with the same benchmark sources as
the four optimized trees. Each game ran separately on all five trees,
rotating the starting tree by game. A machine load change during Coup
affected the first two games, so the comparison reran **all five trees**
for Liar’s Dice and Coup. All five modes passed the Phase 7 checks on
every tree. The control took 7–10% longer than the original run above,
so the changes below are relative to the remeasured control.

Times are **ms for the full mix**: sum each game's median ms per match
times its match count. Divide 4,536 decisions by that total in seconds
to get throughput. The rows are cumulative; compare adjacent rows to
isolate a step. Small differences are sensitive to timing noise.

| Version | Checked | Simulate | Record | Replay | Train |
| --- | ---: | ---: | ---: | ---: | ---: |
| Control | 873.5 | 985.3 | 2,062.9 | 1,949.3 | 1,285.3 |
| + Seat projection reuse | 854.3 | 872.3 | 1,971.5 | 1,960.7 | 1,100.2 |
| + Position reuse | 792.8 | 789.6 | 1,686.0 | 1,683.4 | 1,011.4 |
| + Setup changes | 701.3 | 715.6 | 1,591.4 | 1,570.5 | 927.3 |
| + Encoding and fingerprints | 707.0 | 706.8 | 1,378.8 | 1,355.1 | 928.2 |
| Control decisions/s | 5,193 | 4,603 | 2,199 | 2,327 | 3,529 |
| Final decisions/s | 6,415 | 6,418 | 3,290 | 3,347 | 4,887 |
| Throughput change | +23.5% | +39.4% | +49.6% | +43.8% | +38.5% |

Seat reuse reduced training time by 14.4% on its own. Position reuse
then saved 8.1% in training and 14.5% in recording. The setup step cut
training reset time from 0.399 to 0.265 ms in Poker and 0.312 to 0.220 ms
in Blackjack. The last step cut recording time by 13.4% and replay time
by 13.7%, with little change to the other modes.

Training times below include reset and cleanup. Heap deltas are **KiB
per finished match held open**, recording **off / on**, relative to the
control. They are estimates from separate GC samples.

| Game | Control ms | Final ms | Time change | Final decisions/s | Heap change KiB |
| --- | ---: | ---: | ---: | ---: | ---: |
| Liar’s Dice | 4.670 | 3.156 | −32.4% | 9,050 | +1.1 / +3.4 |
| Coup | 5.479 | 4.139 | −24.4% | 6,945 | +1.0 / +8.6 |
| Hanabi | 8.609 | 5.974 | −30.6% | 3,090 | +7.4 / +20.0 |
| Poker | 0.966 | 0.724 | −25.1% | 4,051 | +1.7 / +5.8 |
| Prisoner’s Dilemma | 20.702 | 16.972 | −18.0% | 11,784 | −0.4 / +3.0 |
| Blackjack | 0.555 | 0.320 | −42.3% | 3,701 | +1.3 / +5.6 |
| Cuttle | 18.259 | 13.344 | −26.9% | 3,447 | +6.5 / +15.7 |

The tradeoff is retaining the current position and requested views.
Recording projects every seat. The median heap increase across games was
1.3 KiB without recording and 5.8 KiB with it. The caches stay out of
saves: mean binary saves shrank by about 40–47 bytes per match, and
portable JSON record sizes matched Phase 7 in every game.

#### Remaining costs

A separate inspector run collected 93,508 samples over the 35 game/mode
pairs. Median shares across games changed as follows. The snapshot row
counts `snapshot()` validation and copying, excluding copies of already
validated data. Caller and operation rows overlap.

| Mode | Work | Phase 7 | Phase 8.3 |
| --- | --- | ---: | ---: |
| Training | `snapshot()` | 41.1% | 25.3% |
| Training | Observation callbacks and checks | 27.1% | 18.2% |
| Training | Position decoding | 8.0% | 0.0% |
| Training | Automerge/Wasm | 25.9% | 37.3% |
| Simulation | Automerge/Wasm | 37.6% | 46.7% |
| Recording | Fingerprinting | 12.4% | 6.4% |
| Replay | Fingerprinting | 14.2% | 6.5% |

No position decode samples appeared in these local matches. They start
from setup and play straight through; restore, resume and merge are outside
the timing loop. A larger share of samples in document operations does not
by itself imply those operations slowed down. In Phase 8.3, Automerge/Wasm
accounted for 31–64% of simulation samples. This is a useful target for the
next comparison, not a prediction of the speedup from changing backends.

### Episode backend comparison

Phase 8.4 adopted `backend: "memory"` for disposable episodes. The gates
were identical game behavior, at least **1.5× simulation** and **1.3×
training** throughput over the optimized Phase 8.3 runtime, and no material
slowdown on the default path. The memory backend cleared both throughput
gates in every game.

`testGameEpisodes.ts` checks the pinned Phase 7 hashes, including RL inputs,
masks and rewards. For the same 684 matches it compares an unrecorded
memory run with a recorded document run at setup and after each of 4,536
decisions: host state, status, all seats' views and menus, and applied
rules. It compares the complete v2 records (including cursors) from recorded
runs on both backends and verifies the memory records through `game.replay()`.
The independent `draw-v2.json` and the 1,000-case batch also run through
both backends in the installed Node and browser checks.

#### Throughput

The control used Phase 8.3 tree `20aa507d` with the same benchmark and
environment factories as the candidates. A second isolated copy omitted
`history.push(action)` in `HistoryManager.recordAction` but still advanced
the timeline. That kept the history empty and avoided periodic undo saves.
The last two rows use the same Phase 8.4 runtime, with normal document
history or a disposable memory session.

The machine and five-round procedure were the same as in the
[shared execution comparison](#shared-execution-comparison). Each game ran
in all four configurations, rotating the first configuration by game.
The remeasured control was 4–7% faster than the earlier Phase 8.3 run.
These are **decisions per second** over the full mix, including setup and
cleanup, using the sum of per-game median times weighted by match count.

| Configuration | Checked | Simulate | Record + export | Verify replay | Train |
| --- | ---: | ---: | ---: | ---: | ---: |
| Phase 8.3 control | 6,731 | 6,676 | 3,510 | 3,556 | 5,079 |
| Control without undo history | 7,069 | 6,967 | 3,649 | 3,678 | 5,258 |
| Phase 8.4 document | 7,042 | 6,847 | 3,587 | 3,619 | 5,216 |
| Phase 8.4 memory | 16,838 | 16,117 | 6,657 | 3,432 | 9,771 |

Disabling history alone gave 1.04× simulation and 1.03× training
throughput. Memory gave **2.41× and 1.92×** against Phase 8.3, or
**2.35× and 1.87×** against the current document backend. Recording
with export improved 1.90× over Phase 8.3. Replay **always builds a
document**: the memory row timed verification of memory-produced records,
which took 3.6% longer than the control. No default document game/mode
median took more than 3.4% longer than the control. The separate
`benchmarkGames.ts --compare` check flagged no regressions.

Times below are **ms per match**, control → memory. Training includes
reset; the last column isolates its contribution.

| Game | Simulation | Training | Training reset |
| --- | ---: | ---: | ---: |
| Liar’s Dice | 2.410 → 1.099 | 3.219 → 1.851 | 0.299 → 0.086 |
| Coup | 2.857 → 1.154 | 4.240 → 2.401 | 0.309 → 0.074 |
| Hanabi | 3.870 → 2.049 | 5.671 → 3.716 | 0.469 → 0.181 |
| Poker | 0.475 → 0.148 | 0.625 → 0.258 | 0.248 → 0.057 |
| Prisoner’s Dilemma | 13.203 → 4.238 | 15.005 → 5.627 | 0.392 → 0.063 |
| Blackjack | 0.291 → 0.070 | 0.327 → 0.101 | 0.214 → 0.040 |
| Cuttle | 11.168 → 6.053 | 14.274 → 8.880 | 0.533 → 0.143 |

The full training mix saved 429 ms, of which 135 ms came from reset.
Closing all 684 training episodes took 1.06 ms on the control and 0.83 ms
in memory. In checked play, creation fell from 141 ms to 17 ms.
Short games benefited most from cheaper setup. The 100-round Prisoner’s
Dilemma runs also improved, despite spending little time in reset.

#### Memory and retention

Median retained JS heap per finished match across the seven games was
**46.7 → 8.0 KiB** without recording and **66.3 → 29.0 KiB** with
recording (Phase 8.3 → memory). Portable record sizes matched in every
game. Memory episodes have no binary document to save.

`benchmarkEpisodeMemory.ts` sampled three runs in fresh processes. These
are medians of within-run changes after forced GC, including runtime
allocations. RSS is for the entire process.

| Workload and interval | Document heap | Memory heap | Document RSS | Memory RSS |
| --- | ---: | ---: | ---: | ---: |
| Counter, decisions 500 → 5,000 | +3,895 KiB | +108 KiB | +40.7 MiB | +11.5 MiB |
| Recorded counter, decisions 500 → 5,000 | +5,902 KiB | +1,800 KiB | +82.9 MiB | +22.3 MiB |
| Released batches, cases 1,000 → 10,000 | −2 KiB | +58 KiB | +2.3 MiB | +38.9 MiB |

The current position has fixed shape in the counter. Recording still
retains one decision per accepted move. In the batch test, each 1,000-case
report was released before sampling. The memory process grew more in RSS
during this interval, then leveled off near 261 MiB, below the document
process's 298 MiB. These samples don't bound peak memory. Keeping a whole
batch report also retains its cases and any exported records.

### Phase 9 qualification

The control was Phase 8.5 (`c8e3c4a`, tree `9a5dbc6f`). The candidate
runtime was `38cb5dc` (tree `c3dfa5a1`). The qualification changes after
that commit concern the tests, CI, help and documentation. The two
checkouts shared dependencies and identical benchmark sources. All 84
game processes matched the [Phase 7 hashes](#seven-game-baseline):
**684 matches and 4,536 decisions** per configuration, including identical
policy frames, masks, rewards and portable record sizes.

Decisions per second, Apple M2, macOS arm64, Node 26.14.0. Each cell uses
the [three-pass comparison](../test/BENCHMARKS.md#phase-9-qualification)
with setup and cleanup included. Replay always reconstructs a document,
including when the source record came from memory.

| Revision and backend | Checked | Simulate | Record + export | Verify replay | Train |
| --- | ---: | ---: | ---: | ---: | ---: |
| 8.5 document | 5,552 | 5,396 | 2,842 | 2,851 | 4,117 |
| 9 document | 5,676 | 5,598 | 2,866 | 2,886 | 4,201 |
| 8.5 memory | 12,979 | 12,617 | 5,201 | 2,662 | 7,567 |
| 9 memory | 13,542 | 13,009 | 5,253 | 2,721 | 7,715 |

Median retained JS heap per open finished match fell from 47.3 to 44.4 KiB
on documents and 8.0 to 5.5 KiB in memory. With recording the corresponding
figures were 66.8 to 63.4 and 29.0 to 25.9 KiB. These are medians across
games of the three per-process medians, not peak memory.

Treat the small timing differences as estimates. The first pass had outliers
in document Hanabi and memory Poker; the next two did not reproduce them.
Across three passes no game/mode median took more than 4.6% longer than its
control. The independent `benchmarkGames.ts --compare` check flagged no
regressions in either fixture. The remeasured document control was about
20–21% slower in simulation and training than the earlier Phase 8.4 document
measurement. Compare revisions within this run, not across machines or dates.

### Poker training comparison

The Poker migration compared the standalone `PokerAEC` at `f539ba7` with
the `SessionAEC` implementation, with recording off. Both ran the same
hands in one Node.js 26.14.0 process on macOS. These are local medians,
not performance thresholds.

| Policy | Decisions | Final chip difference | 0.9 ms/hand | `SessionAEC` ms/hand |
| --- | ---: | ---: | ---: | ---: |
| Basic | 1,173 | −3,246 | 0.033 | 0.886 |
| Rich features, extended actions and shaping | 1,505 | −2,538 | 0.127 | 1.129 |

To repeat the comparison, warm each environment with 80 hands and time
three runs of `reset(seed)` for seeds 0–399. On each turn, read the
actor's observation and choose uniformly from its legal mask using a
`mulberry32(seed + 100)` stream started once per hand. Read both seats'
`last()` results at settlement and close the environment after each run.
Check the decision count and the sum of `player_0` minus `player_1` ending
chips before comparing times. Shaping changes the reward, not the chips.

Keeping only the nine drawable cards after the full shuffle cut the new
hand times from 1.192 and 1.469 ms, respectively. The remaining gap includes
creating and closing a match per hand, committing each decision and producing
private frames. The comparison measures that whole loop.

### Prisoner’s Dilemma training comparison

On macOS with Node.js 26.14.0, the standalone parallel wrapper at `f539ba7`
took **0.00175 ms per round** and `SessionParallel` took **0.166 ms**.
The old wrapper updated two scores and an in-memory history directly.
The new path commits two checked decisions and produces two seat projections
per round. Recording was off. This is an end-to-end comparison, not a timing
of any individual operation.

Warm each environment with ten 100-round episodes. Take the median of
three runs of 40 episodes, calling `reset(seed)` for seeds 0–39 and `close()`
at the end of each run. Start `next = mulberry32(seed + 100)` at each reset.
Choose `Math.floor(next() * 2)` once per seat in roster order and submit both
actions together. In all runs, the 4,000 rounds paid `player_0` 9,049 points
and `player_1` 8,919 points.

### Blackjack Gym training comparison

On macOS with Node.js 26.14.0, a paired run of the one-deck `BlackjackEnv`
measured **47.94 ms per round** at `f539ba7` and **0.84 ms per round** with
`SessionGym`. The original wrapper managed the deck and card placements
with many document changes. The new definition keeps a compact shoe in the
position and commits each decision with its draws and payouts.

Use a fresh process per implementation, one environment and recording off.
Warm up with eight rounds, then take the median of three runs of 40 rounds.
For each run call `reset(seed)` for seeds 0–39. At each reset start
`next = mulberry32(seed + 100)` and sample the ascending legal slots with
`Math.floor(next() * slots.length)` until terminated. Time the whole loop,
including reset and mask reads. Each timed run made 45 decisions and paid
−135. These are local comparisons; the fixture checks use decisions and
rewards rather than a timing threshold.

### Cuttle AEC training comparison

On macOS with Node.js 26.14.0 the classic AEC at `f539ba7` took **3.71 ms
per game** and `SessionAEC` took **18.58 ms**. Each run made 736 decisions
and earned a total of +1.87681 for `player_0` and −1.87681 for `player_1`.

Warm each implementation with eight episodes. In one process alternate
the old and new implementations for three runs each. Take the median of
the per-game times. Each run uses one environment with recording off,
resets for seeds 0–15 and closes at the end. Read the actor's observation
and mask, sample the ascending legal slots with `mulberry32(seed + 100)`
initialized once per game, then step and sum both seats' rewards. The
timings cover the entire episode loop, including resets and cleanup.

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

Gitea runs `npm ci`, installs Chrome for Testing and passes its path to
`npm run release:check` on pushes and pull requests. Use an isolated,
disposable job container for root Docker runners: only there does the
headless launch rely on container isolation instead of Chrome's sandbox.
The [1.0 contracts](api/contracts.md) define the surfaces this gate qualifies.
For a candidate, start in a clean checkout with a new npm cache, Chrome or
Chromium, and the dependencies from `requirements-docs.txt`:

```bash
export npm_config_cache="$(mktemp -d)"
npm ci
CHROME_BIN=chromium npm run release:check
node test/run-all.js --all --only batch,stress
python3 -m mkdocs build --strict
```

Require zero failures and the `Chrome + IndexedDB` conformance result.
Record the revision, runtime versions and the `Verified` line with the
tested tarball's SHA-512 digest. The package check removes the temporary
consumer and tarball on exit. Treat a different digest as a new artifact.

Run the [paired game comparison](../test/BENCHMARKS.md#game-api-comparison)
and [seven-game comparison](../test/BENCHMARKS.md#phase-9-qualification)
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

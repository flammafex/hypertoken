# HyperToken Performance Benchmarks

Use `benchmarkReferenceGames.ts` to profile the seven games and `benchmarkGames.ts`
to compare two revisions on small controlled fixtures. The lower-level suites
measure individual Engine operations, memory and Chronicle.

## Reference game baseline

From the repository root with dependencies installed, on an idle machine:

```bash
mkdir -p .cache
node --expose-gc --loader ./test/ts-esm-loader.js test/benchmarkReferenceGames.ts \
  --profile > .cache/reference-games.json
```

Omit `--profile` for timing and memory only. The benchmark explicitly selects
`document` for its control, including training, even though the reference
environments default to `memory`. Add `--memory` to use disposable episodes
for checked play, simulation, recording and training. Verified replay
always builds a document match, including from a memory record. The JSON
reports `backend` and `replayBackend` separately. Memory matches have no
binary save measurement. Append one game ID to run just
that game: `liars-dice`, `coup`, `hanabi`, `poker`, `prisoners-dilemma`,
`blackjack` or `cuttle`. The default runs a fresh Node process per game,
one at a time. Keep the JSON from each revision and compare the same game,
mode and runtime. `baseline` identifies the tree that supplied the workload
hashes, not the revision being timed. See the [Phase 7 measurements](#seven-game-baseline)
and the [shared execution comparison](#shared-execution-comparison).

When measuring several changes, run the named game in each checkout before
moving to the next game. Rotate which checkout runs first. Keep dependencies
and the three benchmark sources identical. Compare each step with the previous
one and the final checkout with a control timed in the same run. If even the
control moves substantially from an older baseline, report that drift rather
than mixing timings from different runs. Collect CPU profiles separately.
For the [backend comparison](#episode-backend-comparison),
compare the default run with `--memory` using the same revision, seeds
and hardware. `testGameEpisodes.ts` also runs the two backends side by
side, checking the host position and every seat before and after each move.

### Matching the work

`referenceWorkloads.ts` builds a script per seed, starting at zero. At each
decision it orders the legal moves by the game's RL slot and samples uniformly
with `mulberry32(seed + 100)`, initialized once per match. It keeps the player,
menu index, policy slot and actual move. The timed agents follow this script;
they do not run a model or resample decisions.

Before measuring, the runner compares the acting policies' features and masks
with the definition's seat projections. It checks the recorded decisions,
checkpoints, rule names, outcome, script, training frames and rewards against
hashes captured from Phase 7 using `referenceGame.ts`. A warm-up in each mode
also checks final host states and outcomes where available, simulation choices,
re-exported records and episode reward totals. A mismatch fails the run.

| Mode | Work included per match |
| --- | --- |
| `checked` | Create, submit the script's typed moves with `match.play()`, close. This includes legality checks and commits. |
| `simulate` | Create, `simulateMatch()` with one menu-index callback per seat, close. |
| `record` | Same simulation with recording enabled and one `exportRecord()` before close. |
| `replay` | `game.replay()` from a parsed record, with checkpoint and rule verification, then close. |
| `train` | Reset the game's environment, read policy observations and masks, step to termination, collect rewards, close. |

The JSON includes five batch times divided by match count (`samplesMs`),
the median and decisions per second computed from that median. Mode order
rotates so each mode runs in each position once. Lifecycle fields are separate
medians of time **within** those batches. `resetMs` includes binding and the
initial policy frames. Replay builds its match internally. Record text encoding,
fixture comparisons, forced GC and CPU profiling are outside the timed batches.

### Memory and CPU

`memoryBytes` measures JS heap, resident set and external memory before,
while holding 16 finished matches open, and after closing and releasing them.
Each reading follows two forced GC passes with event-loop yields. The matches
follow `checked`, with recording off and on, cycling seeds if fewer than 16
are available. `heapPerMatch` is the median of three `(live − before) / 16`
heap deltas. Expect noise from allocator reuse. The runner also measures
mean binary document bytes (`session.save()`) and UTF-8 JSON record bytes
on the full workload.

For long episodes and repeated batches:

```bash
node --expose-gc --loader ./test/ts-esm-loader.js test/benchmarkEpisodeMemory.ts
```

Each backend and workload gets a fresh process. `plain` and `record`
sample a one-seat counter with a random die after 500, 1,000 and 5,000
accepted decisions, before any export. `batch` runs ten consecutive
1,000-case windows of the three-seat sealed-bid fixture with recording
off. Each report goes out of scope before sampling. The runner compares
final states, portable record hashes and batch hashes across backends.
Heap, RSS and external bytes are post-GC readings, not peak allocations;
compare several runs, especially for small deltas.

`--profile` samples each mode separately with the Node inspector, requesting
one sample every 250 µs over complete batches for at least 750 ms.
`referenceProfile.ts` groups each sample by its nearest recognized synchronous
caller (`stages`) and independently by the work being done (`operations`).
Divide a count by `samples` for its share. For example, copying a legal menu
counts once under `observations` and once under `snapshot`. The two partitions
overlap; `snapshotsByStage` and `observationsByCaller` explain the overlap.
`topSelf` gives the most frequent leaf frames. Inlining, native calls and async
boundaries limit attribution. Review the frame names if the runtime or code
layout changes. Keep these machine-specific measurements outside CI gates.

### Phase 9 qualification procedure

Use Phase 8.5 (`c8e3c4a`) as the control. The [qualification results](#phase-9-qualification)
used the runtime at `38cb5dc`. Extract the control under the checkout so
both resolve the same installed dependencies. Check that the lockfile,
workloads, reference helpers, loader and benchmark agree before timing:

```bash
mkdir -p .cache
base=$(mktemp -d .cache/phase9-XXXXXXXX)
git archive c8e3c4a | tar -xf - -C "$base"
git diff --exit-code c8e3c4a HEAD -- package-lock.json test/benchmarkReferenceGames.ts \
  test/referenceWorkloads.ts test/referenceGame.ts test/referenceProfile.ts test/ts-esm-loader.js
node --loader ./test/ts-esm-loader.js test/benchmarkGames.ts --compare "$base/core/index.ts"
```

For each game, run `test/benchmarkReferenceGames.ts` as above from each
checkout, with and without `--memory`. Keep each JSON output separately.
Use the seven games in the order listed above, numbered 0–6. Start with
control document, candidate document, control memory, candidate memory;
rotate left by the game number modulo four. For the second pass reverse
both the game order and each game's configuration order. For the third,
use games 3, 6, 2, 5, 1, 4, 0 and rotate the original configuration order
left by the game number plus two. Run one process at a time.

Require the original Phase 7 hash on every run. For each game, mode and
configuration, take the median of the three `msPerMatch` values (each a
five-round median). Multiply by the game's match count and sum those times
across games. Divide `4,536 × 1,000` by that total in milliseconds to get
decisions per second. This weights games by actual work rather than
averaging per-game rates. Retain outliers in the raw samples.

## Game API comparison

From the repository root with dependencies installed, run:

```bash
node --loader ./test/ts-esm-loader.js test/benchmarkGames.ts
```

For the 0.9 stabilization baseline, compare with 0.8 (`5f437e3`). Extract
the reference into a fresh directory under `.cache` so both revisions use
the same installed dependencies, including Automerge 3.5.0. This works
without changing the current checkout:

```bash
mkdir -p .cache
base=$(mktemp -d .cache/bench-XXXXXXXX)
git archive 5f437e3 core engine network mcp/PlayerTools.ts ai/interface | tar -xf - -C "$base"
node --loader ./test/ts-esm-loader.js test/benchmarkGames.ts \
  --compare "$base/core/index.ts" > .cache/game-comparison.json
```

`--compare` also accepts another checkout's `core/index.ts`. Both runtimes
use the current test fixtures, seat strategies and batch seed `42`. After a
separate warm-up, the first runner alternates over five paired rounds with
disjoint absolute case ranges. Avoid other CPU-heavy jobs during the run.

| Fixture | Matches per round | Decisions per match | What it exercises |
| --- | ---: | ---: | --- |
| `sealed-bids` | 200 | 3 | Simultaneous choices, private hands and final scoring |
| `baseline-draw` | 20 | 52 | Shuffled deck, front/back removal, random scoring and the first Engine history checkpoint |

Each JSON report includes environment, raw per-round milliseconds per match,
medians, decision throughput and mean UTF-8 bytes per record. The three batch
timings include creation, simulation and shutdown:

- `plain`: recording off.
- `unfinished`: recording on, discard records of finished matches.
- `recorded`: retain every record.
- `replay`: verify a parsed JSON record, excluding parsing and cleanup.
- `debug`: open a debugger, seek to the end, rewind to the midpoint and fork.
  This includes repeated decisions, so only time per match is reported.

All matches must finish at the expected decision count. The runner checks
outcomes across recording modes, re-exported records, debugger prefixes and
the two revisions' complete recorded batches outside the timed sections.
A semantic mismatch fails the run. A positive `changePercent` means slower.
Investigate when the median is more than 10% slower **and** at least four
of five paired rounds exceed 10% (`slowerRounds`). The comparison sets
`regression: true` and exits nonzero in that case. Rerun on a quiet machine
before attributing a slowdown to a change. Timing checks run independently
of the [functional conformance suite](../docs/TESTING.md#game-conformance).

## Results

### Seven-game baseline

The [reference benchmark](#reference-game-baseline) ran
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
game. Memory matches have no binary document to save.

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
the [three-pass comparison](#phase-9-qualification)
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

## Lower-level benchmarks

```bash
# Run performance benchmarks
npm run benchmark

# Run memory benchmarks (the script passes --expose-gc)
npm run benchmark:memory

# Run the Engine, memory and Chronicle benchmarks
npm run benchmark:all
```

**Note:** The suites run many operations across several categories, so a full run can take a while. Use `npm run benchmark` for performance and `npm run benchmark:memory` for memory.

## Performance Benchmarks

### What's Tested

The performance benchmark suite measures operations per second for:

#### Engine Operations
- Simple action dispatch
- Stack creation and drawing
- Sequential action execution
- Policy evaluation overhead

#### Token Operations
- Single token creation
- Batch token creation (100 tokens)
- Metadata read operations
- Metadata write operations

#### Stack Operations
- Stack creation with various sizes (52, 1000 tokens)
- Shuffling operations
- Drawing cards (single and multiple)
- Large-scale stack operations

#### Space Operations
- Space creation
- Token placement (single and batch)
- Moving tokens between zones
- Querying tokens in zones

#### CRDT Operations (Chronicle)
- Chronicle instance creation
- Applying changes (single and batch)
- Serialization to binary
- Deserialization from binary
- Base64 encoding
- Document merging

#### Collection Operations
- Filtering tokens with native array methods
- Counting and querying token collections

#### Large-Scale Operations
- Multiple stacks (10 stacks × 52 tokens)
- Large spaces (1000 tokens)
- Complex engine snapshots
- Source operations (1000 tokens)

#### Real-World Scenarios
- Blackjack hand dealing
- Card game rounds (4 players)
- Token filtering and manipulation
- State persistence (save/restore)

### Output Format

```
📊 Engine: Simple action dispatch (debug:log)
   Iterations: 10,000
   Total Time: 123.45 ms
   Avg Time:   0.0123 ms
   Ops/Sec:    81,234
   Min Time:   0.0100 ms
   Max Time:   0.0500 ms
```

### Running Specific Benchmarks

The benchmarks run sequentially. To run a subset, modify `test/benchmarks.ts` and comment out unwanted sections.

## Memory Benchmarks

### What's Tested

The memory benchmark suite measures heap and external memory usage for:

#### Token Memory
- Single token allocation
- Batch allocations (100, 1K, 10K, 100K tokens)

#### Stack Memory
- Standard deck (52 tokens)
- Large stacks (1K, 10K tokens)
- Multiple stacks (10 × 52 tokens)

#### Space Memory
- Empty space overhead
- Populated spaces (100, 1K, 10K tokens)
- Multi-zone spaces (10 zones × 100 tokens)

#### CRDT Memory
- Empty Chronicle overhead
- Growth with changes (10, 100, 1K changes)
- Serialization overhead
- Document merging memory cost

#### Engine Memory
- Empty engine overhead
- Engine with components (Stack, Space, Source)
- Action history accumulation
- Snapshot memory cost
- Multiple engine instances

#### Real-World Scenarios
- Multiplayer card game (4 players)
- Large simulations (1000 tokens, 500 actions)
- Tournament systems (10 concurrent games)
- Persistent worlds with history

### Output Format

```
📊 Stack with 52 tokens
   Heap Used:    1.23 MB → 1.45 MB (Δ 234.56 KB)
   External:     0.12 MB → 0.15 MB (Δ 30.00 KB)
   Total Impact: 264.56 KB
```

### Important: Garbage Collection

For accurate memory measurements, run with `--expose-gc`:

```bash
npm run benchmark:memory
```

The script automatically uses `--expose-gc` via the npm script. If running manually:

```bash
node --expose-gc --loader ./test/ts-esm-loader.js test/benchmarks-memory.ts
```

Without `--expose-gc`, you'll see a warning but benchmarks will still run (less accurate).

## Understanding the Results

### Performance Metrics

- **Avg Time**: Average time per operation (lower is better)
- **Ops/Sec**: Operations per second (higher is better)
- **Min/Max Time**: Range of execution times (smaller range = more consistent)

### Performance and memory budgets

The benchmark scripts report measurements. They do not assert fixed ops/sec
or memory budgets. Compare a run with a recorded baseline from the same machine
and Node.js version, and judge the change against the variance you measured.

## Interpreting Results

### Good Performance Indicators
- ✅ Linear scaling (2x tokens = 2x time)
- ✅ Consistent min/max times
- ✅ Stable ops/sec across repeated runs
- ✅ Reasonable memory growth

### Performance Red Flags
- ❌ Super-linear scaling (2x tokens = 4x time)
- ❌ Large variance in min/max times
- ❌ Sudden performance drops at specific sizes
- ❌ Exponential memory growth

## Benchmarking Best Practices

### 1. Consistent Environment
Run benchmarks in a consistent environment:
- Close other applications
- Run multiple times and average results
- Use the same Node.js version for comparisons

### 2. Warmup
Benchmarks include warmup runs to allow JIT compilation to stabilize.

### 3. Realistic Scenarios
The "Real-World Scenarios" section tests practical use cases. These are most relevant for application performance.

### 4. Compare Incrementally
When optimizing, compare before/after results for specific operations.

## Adding New Benchmarks

### Performance Benchmark Template

```typescript
await runner.benchmarkAsync('Engine: Create and dispatch', async () => {
  // Everything inside this callback is timed.
  const engine = new Engine();
  await engine.dispatch('debug:log', { msg: 'test' });
}, 1000); // iterations
```

### Memory Benchmark Template

```typescript
await measureMemory('Category: Operation description', () => {
  // Operation to measure
  const tokens = createTestTokens(100);
  // GC happens before and after automatically
});
```

## Continuous Performance Monitoring

### Establishing Baselines

1. Run the same benchmark on both revisions:
   ```bash
   npm run benchmark > benchmarks-baseline.txt
   ```

2. After changes, compare:
   ```bash
   npm run benchmark > benchmarks-current.txt
   diff benchmarks-baseline.txt benchmarks-current.txt
   ```

### Regression Testing

The Forgejo workflow in [`.forgejo/workflows/ci.yml`](../.forgejo/workflows/ci.yml) runs
`npm ci` and `npm run release:check`. It does not run the benchmark scripts. To
gate on benchmarks, add `npm run benchmark` and `npm run benchmark:memory` to a
workflow yourself and compare against a baseline you recorded.

## Optimization Tips

### If Operations Are Slow
1. Check algorithm complexity (O(n²) vs O(n))
2. Reduce object allocations in hot paths
3. Use batch operations instead of loops
4. Profile with `node --prof`

### If Memory Is High
1. Check for memory leaks (objects not being GC'd)
2. Reduce object duplication
3. Use object pooling for frequently created objects
4. Profile with `node --heap-prof`

## Platform-Specific Notes

### Node.js Versions
Performance characteristics may vary between Node.js versions due to:
- V8 engine optimizations
- Garbage collector improvements
- JIT compiler changes

Always specify Node.js version when reporting benchmarks.

### CPU Architecture
Results vary by CPU architecture. Compare runs only on the same machine.

## Troubleshooting

### "Cannot find module" errors
Ensure TypeScript files are compiled:
```bash
npx tsc
```

### Inconsistent results
- Close other applications
- Run benchmarks multiple times
- Check CPU throttling (temperature, power saving)

### Memory benchmarks show no delta
- Verify `--expose-gc` flag is present
- Check that global.gc is available
- Increase allocation size to exceed measurement threshold

## Contributing

When adding features to HyperToken:

1. ✅ Add relevant benchmarks for new operations
2. ✅ Ensure performance remains within guidelines
3. ✅ Document any performance trade-offs
4. ✅ Update this README if adding new benchmark categories

## References

- [Performance API](https://nodejs.org/api/perf_hooks.html)
- [Memory Management](https://nodejs.org/en/docs/guides/diagnostics/memory/)
- [V8 Optimization](https://v8.dev/docs/turbofan)

---

**Last Updated**: 2025-11-22

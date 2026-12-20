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
reports `backend` and `replayBackend` separately. Memory episodes have no
binary save measurement. Append one game ID to run just
that game: `liars-dice`, `coup`, `hanabi`, `poker`, `prisoners-dilemma`,
`blackjack` or `cuttle`. The default runs a fresh Node process per game,
one at a time. Keep the JSON from each revision and compare the same game,
mode and runtime. `baseline` identifies the tree that supplied the workload
hashes, not the revision being timed. See the [Phase 7 measurements](../docs/TESTING.md#seven-game-baseline)
and the [shared execution comparison](../docs/TESTING.md#shared-execution-comparison).

When measuring several changes, run the named game in each checkout before
moving to the next game. Rotate which checkout runs first. Keep dependencies
and the three benchmark sources identical. Compare each step with the previous
one and the final checkout with a control timed in the same run. If even the
control moves substantially from an older baseline, report that drift rather
than mixing timings from different runs. Collect CPU profiles separately.
For the [backend comparison](../docs/TESTING.md#episode-backend-comparison),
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

### Phase 9 qualification

Use Phase 8.5 (`c8e3c4a`) as the control. The [qualification results](../docs/TESTING.md#phase-9-qualification)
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

## Lower-level benchmarks

```bash
# Run performance benchmarks (takes ~3-5 minutes)
npm run benchmark

# Run memory benchmarks (requires --expose-gc, takes ~2-3 minutes)
npm run benchmark:memory

# Run the Engine, memory and Chronicle benchmarks
npm run benchmark:all
```

**Note:** Benchmarks are intentionally comprehensive and may take several minutes to complete. This is normal - the benchmarks test thousands of operations across multiple categories to provide statistically significant results.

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

### Performance Guidelines

| Operation | Expected Ops/Sec | Notes |
|-----------|-----------------|-------|
| Token Creation | > 100,000 | Very lightweight |
| Engine Dispatch | > 10,000 | Depends on action complexity |
| Stack Shuffle | > 1,000 | Uses seeded PRNG |
| CRDT Changes | > 500 | Depends on change size |
| Batch Filter (100) | > 5,000 | Linear scan |
| Batch Filter (1000) | > 500 | Scales linearly |

### Memory Guidelines

| Structure | Expected Memory | Notes |
|-----------|----------------|-------|
| Single Token | < 1 KB | Minimal overhead |
| Stack (52 tokens) | < 100 KB | Includes CRDT overhead |
| Space (100 tokens) | < 200 KB | Zone management overhead |
| Chronicle (100 changes) | < 500 KB | Automerge overhead |
| Engine (full state) | < 1 MB | Depends on components |

## Interpreting Results

### Good Performance Indicators
- ✅ Linear scaling (2x tokens = 2x time)
- ✅ Consistent min/max times
- ✅ High ops/sec for simple operations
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

Add benchmark runs to CI/CD:
```yaml
# Example GitHub Actions
- name: Run Benchmarks
  run: |
    npm run benchmark
    npm run benchmark:memory
```

### Performance Goals

Set performance budgets:
- Engine dispatch: > 10,000 ops/sec
- Token creation: > 100,000 ops/sec
- Stack operations: > 1,000 ops/sec
- Memory per token: < 1 KB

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
Results vary by CPU:
- Apple Silicon (M1/M2): Excellent single-thread performance
- Intel/AMD: May show different patterns
- ARM: Different optimization characteristics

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
**Node.js Version**: v22+ recommended
**Platform**: Cross-platform (Linux, macOS, Windows)

# Migrate an existing game

Start by updating imports and checking your code against the installed
declarations. Keep an older definition available while you verify any
records or saves you need to keep.

## Replace deep imports

Use the exact [package paths](index.md#package-imports), without `.js`.
Relative imports between your own compiled modules still use `.js`.

| Previous use | Import from |
| --- | --- |
| Game definition, player adapters, simulation and replay types | `hypertoken-monorepo` |
| `Engine`, `Token`, `Stack`, `Space`, `Source`, `Chronicle`, `Emitter`, action helpers and seeded utilities | `hypertoken-monorepo/engine` |
| `ConsensusCore`, transports, servers and codecs | `hypertoken-monorepo/network` |
| `StorageAdapter`, `MemoryAdapter` | `hypertoken-monorepo/storage` |
| `FilesystemAdapter` or `IndexedDBAdapter` | `hypertoken-monorepo/storage/filesystem` or `hypertoken-monorepo/storage/indexeddb` |
| `createPlayerMcpServer` or environment classes | `hypertoken-monorepo/mcp` or `hypertoken-monorepo/rl` |
| Browser game runtime | `hypertoken-monorepo/browser` |

Imports into `core/`, `dist/`, examples, benchmark helpers and CLI internals
are private. For a checkout, build before using the package name. For an
installed application, [pack the current checkout](../quick-start.md#install-in-a-separate-project)
if you need to test changes locally.

## Update game code

1. **Submit moves once.** Use `match.playChecked(player, move)` on the host
   or `session.play(move)` for one seat. For registry actions, replace direct
   `engine.apply(action)` calls with `await engine.dispatch(type, payload)`.
   `apply` is a protected execution hook. Inside an action handler use
   [the context's `mutate`](../action-reference/custom-actions.md) for nested writes.
2. **Return data.** Supply [plain JSON](../examples/custom-game.md#game-data)
   for setup options, positions, moves and views. Replace `Date` objects with
   strings or numbers, omit optional properties instead of assigning
   `undefined`, and avoid sparse arrays. Return a complete position from
   `apply` and fired rules. Don't mutate the frozen input.
3. **Keep setup and projections synchronous.** Fetch inputs before `create()`.
   Use `install(engine)` to attach runtime observers synchronously. Put
   required consequences in the definition's `rules`; observer writes can
   invalidate a recording.
4. **Declare capabilities.** A payload-free move uses `void`; omit the
   `payload` field. Specify `View` as the fourth `GameDefinition` parameter
   for a typed observation table. Without observations, TypeScript omits
   session and simulation access. For a dynamic recording choice, narrow
   with `if (match.recording)` before exporting.
5. **Check results at the right boundary.** Host results include diagnostics.
   Player results omit them. Narrow MCP replies on `isError`. Copy a
   read-only list before sorting or modifying it.

## Check saved data and records

| Identifier | What it controls |
| --- | --- |
| Package version | Which code, imports and declarations you install. |
| Game `id` and `version` | Which definition can interpret a position or record. Bump the definition version for incompatible changes to game data or rules. |
| Record `format` and `version` | `hypertoken.game-record` v2 contains replay evidence. V1 lacks checkpoints and cannot be verified by changing its version number. |
| Random algorithm | `mulberry32-v1` identifies the match stream. A saved game needs the algorithm, original seed and current cursor. |
| Storage version | The adapter's saved-document format. It does not identify a game's rules. |
| Service protocol | A client and its server must agree on their messages independently of these file formats. |

Keep old records paired with the definition that produced them. Run a
[verified replay](../concepts/deterministic-replay.md) to check the full
history. A [save or snapshot](../persistence/save-load.md) resumes a position
without replaying decisions. Neither a package upgrade nor a matching game
ID supplies missing random state or reconstructs an unrecorded decision log.

Before switching a host over, [test a private view, an illegal move and a
recorded continuation](../testing-games.md) with the new build.

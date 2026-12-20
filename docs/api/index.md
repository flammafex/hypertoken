# API overview

The [Game API](game-api.md) is the starting point for game authors. See
[the TypeScript tutorial](../examples/custom-game.md) for runnable examples
or [migration](migration.md) for changes to imports, data and saved games.
The [1.0 contracts](contracts.md) identify stable interfaces and the
advanced, experimental and independently versioned integrations.
The package is ESM. In a checkout, run `npm run build` before using the package name.

```ts
import {
  defineGame, createHumanAdapter, createMcpAdapter, createRLAdapter,
  simulateMatch, simulateBatch, GameReplayDivergenceError,
  type GameDefinition, type CompiledGame, type GameInstance, type GameEpisode, type GameBackend,
} from "hypertoken-monorepo";
```

`defineGame()` compiles a `GameDefinition` into a `CompiledGame`. Use its
`create`, `restore`, `resume`, or `replay` methods to get a host match.
For disposable simulations, `create` can use an [in-memory match](game-api.md#choose-a-backend).
`debugReplay` gives the host a cursor over a recorded game. A divergence
identifies the first mismatched checkpoint or rule trace.

Define `observations` to enable `match.status()`, `match.observe(player)`,
`match.forPlayer(player)`, and simulation. Give adapters a player session.
When eligibility is secret, [filter the turn list](game-api.md#players-and-adapters)
with `observations.privateTurns`.
Keep the match, `match.engine`, the synchronous `install(engine)` hook,
and all recordings on the host.

## Package imports

The table lists every supported subpath. Append the path to `hypertoken-monorepo`
exactly as shown, without `.js`. For example:

```ts
import { Engine, Stack, Token } from "hypertoken-monorepo/engine";
import { MemoryAdapter, type StorageAdapter } from "hypertoken-monorepo/storage";
```

| Subpath | Use it for |
| --- | --- |
| [`/model`](model.md) | Experimental plain-data tokens, ordered collections, zones, draw pools and token-set loaders |
| [`/engine`](engine-api.md) | `Engine`, `Chronicle`, `Token`, `Stack`, `Space`, `Source`, `Emitter`, actions, observers, `RuleEngine`, `GameLoop`, seeded helpers, token-set loaders, checkpoint attestation |
| [`/storage`](storage-api.md) | `StorageAdapter`, save types, `STORAGE_VERSION`, `MemoryAdapter` |
| [`/storage/filesystem`](../persistence/filesystem.md) | `FilesystemAdapter` and options for Node.js |
| [`/storage/indexeddb`](../persistence/indexeddb.md) | `IndexedDBAdapter` and options for browsers |
| [`/network`](network-api.md) | `ConsensusCore`, sync types, peer transports, codecs, relay and authoritative servers |
| [`/mcp`](../ai/mcp.md) | `createPlayerMcpServer` and `createMcpAdapter` |
| [`/rl`](../ai/rl-environments.md) | Gym, AEC and parallel environments, `SessionGym`, `SessionAEC`, `SessionParallel`, `ONNXAgent`, `createRLAdapter` |
| [`/browser`](../browser/index.md) | The seven root exports and their types, with browser dependencies bundled |

When migrating, move low-level root imports to `/engine` or `/network`.
Replace imports such as `/core/storage/MemoryAdapter.js` and `/mcp/PlayerServer.js`
with `/storage` and `/mcp`. Internal files, examples, benchmark helpers and
CLI modules aren't package imports. The installed `hypertoken` command
provides the CLI. The `exports` map in `package.json` defines these boundaries.

## Advanced: working directly with the Engine

This is part of the advanced Engine API (`hypertoken-monorepo/engine`). Games written with `defineGame()` don't need it; see [what is stable](contracts.md#choose-a-surface).

1. Create the game document (`Chronicle`).
2. Attach a deck (`Stack`), board (`Space`), or combined draw pool (`Source`) to that same document.
3. Construct an `Engine` with those components.
4. Mutate through `await engine.dispatch(type, payload)`.
5. Observe `state:changed` on the Chronicle or `state:updated` on the Engine.

All containers are views over one Automerge document. Tokens are immutable
values. Concurrent changes merge using Automerge CRDT semantics; this is not
transactional last-command-wins gameplay.

See [Engine API](engine-api.md), [Token API](token-api.md), and the storage and
network pages for operational integrations.

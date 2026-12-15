# Persistence

## Choose what to keep

| Goal | Capture | Continue |
| --- | --- | --- |
| Try an alternative now | `const branch = match.fork()` | [Play on the branch](../concepts/forkable-worlds.md) |
| Resume later from a named save | `await match.persist(storage, name)` | `await game.resume(storage, name)` |
| Keep the position and local action log together | `const snapshot = match.snapshot()` | `game.restore(snapshot)` |
| Verify the decisions from setup | `const record = match.exportRecord()` | `await game.replay(record)` |

The first three preserve the random cursor and, if recording was enabled,
the accepted decision prefix. [Replay](../concepts/deterministic-replay.md)
requires recording and checks the history by executing it again. All of
these artifacts can contain private information. Keep them on the host.
See the [runnable continuation example](../examples/custom-game.md#continue-a-match).

Use a [memory adapter](memory.md) for tests, a [filesystem adapter](filesystem.md)
in Node.js or [IndexedDB](indexeddb.md) in a browser. A missing named save
returns `null` from `game.resume()`.

## Engine storage

When working directly with the [Engine](../api/engine-api.md), attach a
`StorageAdapter` to save and load the current document:

```ts
engine.useStorage(adapter);
await engine.persist("save-name", "optional description");
await engine.resume("save-name");
```

The stored payload is a base64-encoded Automerge document. Metadata includes
the save name, timestamp, storage version, optional description, and byte
size. `listSaves()` returns metadata newest first; `deleteSave()` removes a
named save.

`engine.resume()` loads into that Engine and returns a boolean. [Loading,
restoring](save-load.md) and [compaction](compaction.md) require a disconnected
Engine.

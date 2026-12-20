# Save and load

## Defined games

Use `await match.persist(storage, name, description)` to attach a storage
adapter and save the document. `await game.resume(storage, name)` returns a
new playable match, or `null` if no save exists. Both default to `"autosave"`.
Resume checks the game ID, version, and managed random state in the document,
then installs the definition's runtime without rerunning setup or reseeding.
Defined-game saves lacking random state cannot be resumed.

For a JSON snapshot that also includes local action history, use
`match.snapshot()` and `game.restore(snapshot)`. See the [worked example](../examples/custom-game.md#continue-a-match).

Saves and snapshots of recorded matches preserve the decision prefix and
checkpoints. Reconstruction checks that the current position still matches
the journal's last checkpoint without rerunning the earlier moves. To
verify those moves from setup, [export and replay the record](../concepts/deterministic-replay.md).

## Engine saves

Attach storage before using Engine save operations:

```ts
const storage = new FilesystemAdapter({ dir: "./saves" });
engine.useStorage(storage);

await engine.persist("my-game", "after turn 5");
const loaded = await engine.resume("my-game");
if (!loaded) console.log("No save found");
```

`persist(name, description?)` serializes the current Chronicle and calls the
adapter. `resume(name)` returns `true` when a record is found and loaded and
`false` when it is absent. `listSaves()` returns `SaveMetadata[]`, sorted by
timestamp descending; `deleteSave(name)` deletes a record.

Resume requires a disconnected, idle Engine. If the document changes or an
action completes while storage is loading, `resume()` rejects the stale load
and keeps the newer timeline. Even an accepted no-op advances action history.

`restore()` and `resume()` reject while network or sync is attached. After a
successful load they rebind the Stack, Source, and Space facades. `resume()`
also clears stale action history and checkpoints.

Saves made before container ordering version `1` need migration. Ordered Stack,
Source, and Space operations fail closed on those documents. Draws, shuffles,
and placements don't rewrite them. After disconnecting all network and sync
attachments, migrate the Engine once:

```ts
engine.migrateLegacyContainers({
  sourceBindings: [
    { stackId: "persisted-stack-id", stack: sourceStack },
  ],
});
```

A legacy Source needs one binding for each persisted `stackIds` entry. Each
binding passes the matching Stack facade. Missing, duplicate, unmatched, or
inconsistent bindings abort before anything changes. The migration is one
Chronicle change, and the Source facade is rebound only after it succeeds.

Auto-save can be enabled with `engine.enableAutoSave(intervalMs, name)` and
stopped with `disableAutoSave()`. Auto-save failures are reported through the
Engine's debug path; choose an interval and backup policy that tolerate a
crash between writes. Saves are full document snapshots, so size can grow as
the CRDT grows.

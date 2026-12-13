# Save and load

## Defined games

Use `await match.persist(storage, name, description)` to attach a storage
adapter and save the document. `await game.resume(storage, name)` returns a
new playable match, or `null` if no save exists. Both default to `"autosave"`.
Resume checks the game ID and version in the document, then installs the
definition's runtime without rerunning setup.

For a JSON snapshot that also includes local action history, use
`match.snapshot()` and `game.restore(snapshot)`. See the [worked example](../examples/custom-game.md#continue-a-match).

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

Auto-save can be enabled with `engine.enableAutoSave(intervalMs, name)` and
stopped with `disableAutoSave()`. Auto-save failures are reported through the
Engine's debug path; choose an interval and backup policy that tolerate a
crash between writes. Saves are full document snapshots, so size can grow as
the CRDT grows.

# Storage API

Persistence uses the `StorageAdapter` interface; it is an adapter boundary, not
an ActionRegistry category.

```ts
interface StorageAdapter {
  save(name: string, data: string, description?: string): Promise<void>;
  load(name: string): Promise<SavedGame | null>;
  delete(name: string): Promise<void>;
  list(): Promise<SaveMetadata[]>;
}
```

`SavedGame` contains `{ metadata, data }`. Metadata contains `name`,
`timestamp`, `version`, optional `description`, and `size`. `version` is the
save format version, `STORAGE_VERSION` (currently `1.0.0`), that the adapter
stamps on each save. It doesn't identify the package or a game's rules; see
[migration](migration.md#check-saved-data-and-records). `data` is the
base64-encoded Automerge document produced by `Chronicle.saveToBase64()`.

Import `StorageAdapter`, `SavedGame`, `SaveMetadata` and `STORAGE_VERSION`
from `hypertoken-monorepo/storage`. Choose the adapter for your host:

- `MemoryAdapter` from `/storage` — process-local `Map`, with `clear()` for tests.
- `FilesystemAdapter({ dir? })` from `/storage/filesystem` — Node.js JSON files, defaulting to `./saves`.
- `IndexedDBAdapter({ dbName? })` from `/storage/indexeddb` — browser storage, defaulting to `hypertoken`.

For a [defined game](../examples/custom-game.md#continue-a-match), call
`await match.persist(adapter, name)` and `await game.resume(adapter, name)`.
Use `await adapter.list()` and `await adapter.delete(name)` to manage saves.

For [direct Engine use](../persistence/save-load.md#engine-saves), attach
`engine.useStorage(adapter)`, then use `persist`, `resume`, `listSaves` and
`deleteSave`. Resume requires a disconnected Engine and clears stale local
action history after loading.

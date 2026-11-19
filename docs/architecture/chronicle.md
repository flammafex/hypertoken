# Game document (Chronicle)

`Chronicle` is the Engine's game document and the implementation of `IChronicle`. It wraps `A.Doc<HyperTokenState>` from `@automerge/automerge`, exposes state, applies changes with `A.change`, and emits `state:changed` with a source such as `local`, `sync`, `merge`, or `load`.

Chronicle also owns Automerge serialization, load, merge, fork, and sync protocol calls. `save()` and `saveToBase64()` support adapters and snapshots. `fork()` clones the current document into a new actor branch; `merge()` combines documents through Automerge.

`newEpoch()` creates a fresh document from current state with `A.from(A.toJS(doc))`. This is compaction: pre-epoch CRDT history is discarded. The Engine refuses compaction while network or sync is attached, and all peers must compact at the same game boundary.

`IChronicle` is the document interface used by the Engine, sync manager, and history manager.

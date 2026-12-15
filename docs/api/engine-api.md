# Engine API

`Engine` extends `Emitter` and coordinates dispatch, CRDT-backed containers,
history, rules, networking, persistence, compaction, and forks.

## Construction

```ts
import { Engine, type EngineOptions } from "hypertoken-monorepo/engine";

const options: EngineOptions = {};
const engine = new Engine(options);
```

`EngineOptions` supports `session`, `stack`, `space`, `source`, `autoConnect`,
`useWebRTC`, `networkOptions`, [local actions](../action-reference/custom-actions.md),
an optional profiler, and an optional `checkpointAttester`. Supplied containers
must share the exact same Chronicle session.

`CheckpointAttester` receives an already-created
`CheckpointAttestationRequest` and returns a `CheckpointAttestationResult`.
`Engine.attestCheckpoint(request)` validates the caller-supplied digest, kind,
and version, then delegates to that attester. It does not create or hash state,
commitment, or Automerge bytes, and it does not persist the returned proof.

## Core methods

- `dispatch(type, payload?, opts?) => Promise<any>` executes a registry action.
- `dispatchChecked(...) => Promise<DispatchOutcome>` returns `{ ok: true,
  result }` or a structured failure with `UNKNOWN_ACTION` or
  `ACTION_HANDLER_ERROR`.
- `apply(action)` is a protected execution hook for subclasses. Direct calls
  outside dispatch throw before the handler runs.
- `on/off/once` come from `Emitter`; useful events include `engine:action`,
  `engine:error`, and `state:updated`.
- `attestCheckpoint(request: CheckpointAttestationRequest) =>
  Promise<CheckpointAttestationResult>` delegates an already-created checkpoint
  request to the configured attester.
- Attestation emits `checkpoint:attested` on success and
  `checkpoint:attestationFailed` when the provider fails. Both events expose
  only `{ digest, kind, version }`. Validation failures and an unconfigured
  attester throw without emitting either event; see [checkpoint attestation](../security/checkpoint-attestation.md).
- `state`, `describe({ detail? })`, `_gameState`, and `_agents` expose
  materialized views where implemented by the source.

## Lifecycle and history

`engine.isIdle` is true when no dispatch or attached Rule Engine job is in
flight. `await engine.whenIdle()` waits for that boundary. `undo()`, `restore()`,
`resume()`, and `compact()` require it.

`await engine.shutdown()` stops auto-save, disconnects the
Engine, clears policies and history, and emits `engine:shutdown` once.
`engine.isClosed` then reads `true` and new dispatches fail.

`undo()` restores using periodic checkpoints (every 50 actions, at most five),
so it is not a per-action snapshot system. `snapshot()` returns CRDT base64 data
plus history; `restore(snapshot)` reloads it while disconnected.

`compact()` starts a new CRDT epoch and clears history. It rejects while network
or sync is attached. All peers must compact at the same epoch boundary.

`fork()` creates a divergent branch with shared ancestry. `mergeFrom(fork)` uses
Automerge conflict resolution for divergent scalars and collections; it does
not replay the fork's actions as a sequential log.

## Operational methods

`connect(url)`, `disconnect()`, `shutdown()`, `useStorage(adapter)`,
`persist(name?, description?)`, `resume(name?)`, `listSaves()`,
`deleteSave(name)`, `enableAutoSave(intervalMs?, name?)`, and
`disableAutoSave()` are operational APIs, not registry action names.

`networkOptions.getAdmissionCredential?: () => Promise<unknown>` is an
application callback for a future/experimental relay admission provider. It is
called afresh for each WebSocket connection, including reconnects, and its
opaque result is sent only as the reserved admission frame. It is not a player
identity or transport-encryption mechanism. With no callback and no configured
relay admission provider, the relay retains its exact open legacy behavior.

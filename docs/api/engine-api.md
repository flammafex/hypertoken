# Engine API

`Engine` extends `Emitter` and coordinates dispatch, CRDT-backed containers,
history, rules, networking, persistence, compaction, and forks. This is part of
the advanced Engine API (`hypertoken-monorepo/engine`). Games written with
`defineGame()` don't need it; see [what is stable](contracts.md#choose-a-surface).

## Construction

```ts
import { Engine, type EngineOptions } from "hypertoken-monorepo/engine";

const options: EngineOptions = {};
const engine = new Engine(options);
```

`EngineOptions` supports `session`, `stack`, `space`, `source`, `autoConnect`,
`useWebRTC`, `networkOptions`, [local actions](../action-reference/custom-actions.md),
an optional profiler, and an optional `checkpointAttester`. Supplied containers
must share the exact same game document (Chronicle). Construction does not initialize
`doc.gameLoop`.

Checkpoint attestation is experimental. `CheckpointAttester` receives an already-created
`CheckpointAttestationRequest` and returns a `CheckpointAttestationResult`.
`Engine.attestCheckpoint(request)` validates the caller-supplied digest, kind,
and version, then delegates to that attester. It does not create or hash state,
commitment, or Automerge bytes, and it does not persist the returned proof.

## Core methods

- `dispatch(type, payload?, opts?) => Promise<any>` executes a registry action.
- `dispatchChecked(...) => Promise<DispatchOutcome>` returns `{ ok: true,
  result }` or a structured failure. For failure semantics, see
  [dispatch outcomes and failures](../architecture/engine.md#dispatch-outcomes-and-failures).
  For defined-game moves, use `match.playChecked()` on the host or
  `session.play()` for a seat instead.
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
- `state` and `describe({ detail? })` expose materialized views. The
  underscore getters `_gameState` and `_agents` are internal. The registry
  uses them, so don't depend on them.

## Observe committed actions

```ts
const unsubscribe = engine.observeAction(action => {
  if (action.type === "game:play") console.log("Move committed", action.id);
}, { priority: 10 });

// When this consumer is no longer needed:
unsubscribe();
```

`observeAction(notify, { priority = 0 }?)` invokes `notify(action)`
synchronously after a successful dispatch is recorded and `engine:action`
has been emitted. Priority must be finite; higher numbers run first and ties
follow registration order. The only argument is frozen `{ id, type, timestamp }`
metadata. The observer gets no reference to the Engine, payload or result.

Nested dispatch skips an observer while its callback is active, and the
Engine caps synchronous observer nesting. Registration rejects `async`
functions. A thrown exception or an unexpected returned promise is reported
via `engine:error` (`phase: "observer"`, `postCommit: true`) without changing
the original dispatch result. Notification promises are not awaited. Use
the [Rule Engine](../architecture/rule-engine.md) for asynchronous follow-up
work. Keep validation and mandatory effects in the move and its definition
rules or in the registry action handler.

## Lifecycle and history

`new RuleEngine(engine)` automatically attaches the Engine's single
[post-commit rule queue](../architecture/rule-engine.md). `engine.isIdle` is
true when neither a dispatch nor a job from that queue is in flight.
`await engine.whenIdle()` waits for both, including rule-generated cascades.
`undo()`, `restore()`, `resume()`, and `compact()` require that boundary.

For advanced registry workflows only, `const loop = await engine.enableGameLoop(100)`
initializes missing `doc.gameLoop` state and returns its `GameLoop` facade.
Existing loop state is preserved. Recorded matches reject this call to
protect their journals. For defined games use
[`match.status()`](game-api.md#host-match) instead.

`await engine.shutdown()` stops auto-save, disconnects the
Engine, clears action observers and history, and emits `engine:shutdown` once.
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
application callback for the experimental [relay admission](network-api.md#experimental-relay-admission)
provider. It is called afresh for each WebSocket connection, including reconnects,
and its opaque result is sent only as the reserved admission frame. It is not a
player identity or transport-encryption mechanism. With no callback and no
configured relay admission provider, the relay keeps its open legacy behavior.

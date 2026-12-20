# Engine dispatch and authoritative-view safety

This note describes the safety boundaries implemented by `Engine`,
`AuthoritativeServer`, and `RoomAuthoritativeServer`.

## Dispatch completion and failures

`Engine.dispatchChecked(type, payload, opts)` resolves to a discriminated outcome:

```ts
type DispatchOutcome<T> =
  | { ok: true; result: T }
  | {
      ok: false;
      error: {
        code: DispatchErrorCode;
        message: string;
        stateMayHaveChanged: boolean;
      };
    };
```

Narrow on `outcome.ok` before reading `result` or `error`. Error codes are
`UNKNOWN_ACTION` and `ACTION_HANDLER_ERROR`.

The legacy `dispatch()` API still returns the handler result, but now rejects
with `DispatchError` on failure. A successful handler that returns no value
continues to resolve to `undefined`; `undefined` is not a failure signal.

Both APIs wait for promise-like handler results. History recording,
`engine:action`, observer notification, and authoritative success acknowledgement
happen only after asynchronous completion succeeds. A rejection is reported as
a failure and is not recorded as a successful action. Failures emit exactly one
`engine:dispatchFailed` event. When a handler changed the Chronicle reference
before failing, `stateMayHaveChanged` is true and only undo checkpoints are
invalidated; successful history is preserved.

Dispatch is **not transactional**: there is no handler rollback guarantee. If a
handler mutates state and then throws or rejects, those earlier mutations may
remain even though dispatch reports failure. Validate before mutation and make
multi-step handlers explicitly atomic where the game requires it.

`Engine.apply()` is a protected subclass hook. Direct calls fail at runtime
before executing a handler. Use `dispatch()` or `dispatchChecked()` for each
public action. A defined game's `game:play` requires its own dispatch, so
`context.mutate("game:play", ...)` also fails before execution.

Registered actions receive a frozen third-argument execution context. Their
`context.mutate(type, payload)` helper invokes another registry handler without
creating a nested Action/history/observer/rule lifecycle. The helper expires
when the outer handler settles, before success or failure events. State events
and profiling still run normally. Public `engine.dispatch()` calls, including
RuleEngine and Script actions, retain independent lifecycles.

## Rule evaluation queue

`RuleEngine` evaluates jobs FIFO and runs one job at a time. Reentrant
`engine:action` events are queued instead of dropped; `await rules.whenIdle()`
waits for the current job and all rule-generated cascades. Each job refreshes
the CRDT fired markers, and once rules reserve their local name before the
public conditional `rule:markFired` claim. A once sequence runs only when that
claim returns `true`; the mark and sequence remain ordinary public actions.
Condition, claim, and sequence failures emit `rule:error` and do not poison
later queued jobs. This is local queue/claim coordination only, not a global
cross-peer exactly-once guarantee or causal-loop detector.
Construction and read-only evaluation leave the document untouched.
The conditional claim initializes a missing `rules.fired` document section
inside the same Chronicle transaction, so once rules remain claimable after
restoring legacy snapshots that predate rule state.

## Final outbound projection

Every built-in authoritative-server send passes through:

```ts
protected projectOutbound(
  principal: OutboundPrincipal,
  category: OutboundMessageCategory,
  payload: any,
): any | null
```

The principal contains `clientId` and, where available, `roomCode` and
`playerIndex`. Override this final policy boundary to enforce application
disclosure rules. Returning `null`/`undefined`, throwing, or failing
serialization denies the send. The built-in paths covered include welcome,
state describe/broadcast, history, room create/join/leave/list/errors, and
dispatch success/errors (as well as protocol errors). Unknown/custom message
shapes are denied unless an override explicitly projects them.

`projectHistory(principal, entry, index)` separately projects individual history
entries. Its default returns `null`, so history responses contain no actions.
Projection failures for one entry omit that entry.

Safe defaults disclose only minimal state: the base server exposes history
length, while room views expose room membership/code and history length. History
entries are denied. Dispatch acknowledgements and errors omit the submitted
payload and handler result; correlation IDs and action type may be retained, and
errors are sanitized.

### Compatibility and migration

`getStateForClient(clientId)` and room-aware
`getStateForRoom(roomCode, clientId)` remain supported. Existing subclasses can
continue using them to construct player-specific state. For a hardened server:

1. Keep those hooks as the game-specific state-view builders.
2. Override `projectOutbound` for the final per-principal envelope and disclosure
   policy.
3. Override `projectHistory` only for fields that are safe to reveal.

Room and non-room sends share the same final projection boundary. Custom code
should use `sendToClient` rather than writing directly to a WebSocket.

## Legacy container ordering migration

`Stack`, `Source`, and `Space` now require ordering version `1` metadata before
ordered operations can mutate a document. Older snapshots fail closed with a
migration-required error; they are not lazily rewritten by `draw`, `shuffle`,
or placement operations.

After disconnecting all network and sync attachments, migrate a legacy engine
atomically:

```ts
engine.migrateLegacyContainers({
  sourceBindings: [
    { stackId: "persisted-stack-id", stack: sourceStack },
  ],
});
```

Legacy Source state must provide one binding for every persisted `stackIds`
entry. The migration preserves those IDs and deterministically assigns source
entry identities by canonical token content, persisted stack order, and
occurrence. Missing, duplicate, unmatched, or inconsistent bindings abort
before either CRDT or Source facade state changes. The migration performs one
Chronicle change and rebinds Source facades only after that change succeeds.

## Document-backed resets and facades

New Stack documents persist nominal reset tokens in `resetTemplate`. New Source
documents persist nominal templates in `resetTemplates`, keyed by their stable
persisted stack IDs. These templates exclude membership identity metadata, so
`Stack.fromDocument(session)`, `Source.fromDocument(session)`, and
`Space.fromDocument(session, name)` can bind directly to a forked document
without a parent facade. Reset validates the document-owned templates before
mutating; missing or incomplete templates fail closed. Reset-created Stack
entries live in keyed `resetEntries`, while Source uses nested keyed entries by
active persisted stack ID. Facades expose the rank-ordered union of ordinary
and keyed membership, and reset edits those stores granularly for merge-safe
concurrency.

`Engine.restore()` and `Engine.resume()` reject while network or sync is
attached. After a successful load they rebind the Stack, Source, and Space
facades before reporting completion; resume also clears stale action history
and checkpoints.

## Scope and non-goals

Projection is view-only. It does not authenticate peer-authored state or make
a CRDT update trustworthy. It also does not protect raw P2P
CRDT synchronization, and `UniversalRelayServer` remains an opaque relay rather
than an authoritative projection boundary.

A reconnect creates a new connection identity and receives a freshly computed,
projected welcome view. There is no durable reconnect/catch-up protocol.
Durable request idempotency and encrypted state storage are deferred concerns
and must not be inferred from these APIs.

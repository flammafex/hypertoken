# Engine

`engine/Engine.ts` is the application-facing coordinator. It resolves one canonical `IChronicle` session for supplied `Stack`, `Space`, and `Source` instances, rejects mismatched sessions, and exposes dispatch, event, networking, storage, history, compaction, fork, and merge operations.

An explicit `session` takes precedence. Otherwise the Engine uses the first supplied Stack, Space, or Source session, and creates a Chronicle when none is supplied. Every supplied component must reference that exact session. The Engine rejects a mismatch before it initializes missing state. `engine.fork()` binds no-write Stack, Space, and Source facades to the forked session before it constructs the child Engine.

`engine/actions.ts` contains the shared TypeScript `ActionRegistry`. Built-in handlers cover stack, space, source, agent, token, batch, game, rule, and debug operations. The Engine resolves [local handlers](../action-reference/custom-actions.md) before this registry. `registerAction()` changes the shared registry.

[`defineGame()`](../examples/custom-game.md) creates independent matches. Both backends use `DispatchLane` to isolate commands and prevent overlapping decisions. `GameDefinition` validates each move and settles the definition's rules on detached data. The position store checks the original identity before publishing the position, cursor and optional decision together.

The position returned by the game is complete: an omitted field is removed. Every accepted move advances a private runtime revision, even when neither position nor cursor changes. This invalidates an outstanding agent choice based on the old turn. Document changes also invalidate outstanding choices. Discarding undo metadata alone has no effect. On a document match the move still enters Engine history; without recording, an unchanged position and cursor add no document change.

`engine/PlayerObservation.ts` compiles the optional [observation callbacks](../examples/custom-game.md#player-observations). The host caches the roster and status per revision and a validated view and menu per requested seat. `game:play` checks membership, eligibility and the entire command against that revision before running the move's own validation. Each public observation is detached and deeply frozen, including its status and move payloads.

A local commit can reuse its validated position if the stored value matches exactly. A synchronous listener can read or replace the document during publication, so the commit never overwrites an existing cache entry. Forks, loads, merges and compaction that produce a new document get independent reads. The caches use weak keys and aren't serialized.

The host schedule determines eligibility before projection. `observations.privateTurns` filters that schedule for the observation and its `legalMoves` callback. [Cuttle](../examples/cuttle.md#authoritative-rooms) uses this to keep a response window from identifying the players who hold Nines.

`match.forPlayer(player)` binds a [player session](../examples/custom-game.md#player-sessions) to that match's observation and checked play functions. The session captures the seat ID, reads current observations on demand, and returns only the move status and a limited set of rejection codes. The Engine and full move results stay with the host.

The [player adapters](../examples/custom-game.md#player-adapters) keep the latest projected observation and its index-to-command mapping. They compare the current projection before submitting a selection through the session. The menu ID is local to the adapter, so it reveals no document version or history length. Only `mcp/PlayerServer.ts` needs the MCP SDK to serve these tools.

`doc.game` holds the position and random cursor as one immutable JSON value with sorted keys. A move that changes either writes one operation; an unchanged one writes none. Merging two branches keeps one branch's position together with its cursor, never a mixture of both. Hosts replace a position with the match-local `game:setPosition` action, `{ value, cursor? }`, which keeps the current cursor by default and stops a recording. The `doc.gameDefinition` tag identifies the compatible game ID and version, and stores the seed and algorithm identifier. [Match reconstruction](../examples/custom-game.md#continue-a-match) checks that tag and runs `install(engine)` once on the new Engine. Snapshots carry data; the caller supplies the executable definition. `engine.isDispatching` and the attached Rule Engine's `isIdle` guard match captures between moves.

On the default backend, [game recordings](../concepts/deterministic-replay.md) store the
original setup inputs, seed, and accepted decisions in a host-only journal
inside the document, separate from Engine history. Each decision and
checkpoint commits atomically with the position and cursor. Recording uses
the same canonical position text for storage and its v2 fingerprint. Replay
creates a fresh match, uses normal move dispatch, and compares semantic checkpoints.

`DocumentGame` owns reconstruction, reinstallation and journal invalidation.
For [memory matches](../api/game-api.md#choose-a-backend), `GameRuntime`
binds the same player and host functions to a private store that holds a
validated position and cursor directly. It allocates no Engine, Chronicle,
network services, containers, action history or undo checkpoints. A
recording computes the same v2 checkpoints and appends decisions to a
private list. Closing releases the position and list. The memory match exposes
only the common host operations, so neither callers nor an `install` hook
can treat this session as a persistent or synchronized document.

The document Engine's dispatch lifecycle is:

1. Construct an `Action`. For `game:play`, validate and freeze a detached copy of the command.
2. Take a checkpoint when the history interval requires one.
3. Invoke the registry handler through the protected `apply()` hook.
4. Advance the timeline, retain the action on document matches and emit `engine:action`. The attached [Rule Engine](rule-engine.md) queues post-commit evaluations on that event.
5. Invoke [action observers](../api/engine-api.md#observe-committed-actions) synchronously in descending priority and registration order for ties. Give each callback frozen `{ id, type, timestamp }` metadata rather than the live action. Report thrown exceptions and unexpected promises without changing the dispatch result.

`engine.whenIdle()` waits for dispatch and the Rule Engine queue. Use that
queue, not action observers, for asynchronous follow-up work.
The [optional registry GameLoop](game-loop.md) follows
`state:updated` only after the host opts in; it does not drive defined-game
play. The host reads `match.status()` for the schedule and outcome.

Action profiling is opt-in through `EngineOptions.profiler`; ordinary engines do not profile implicitly.

## Dispatch outcomes and failures

`dispatchChecked()` resolves to an outcome instead of throwing:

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

Narrow on `outcome.ok` before reading `result` or `error`. The codes are `UNKNOWN_ACTION` and `ACTION_HANDLER_ERROR`.

`dispatch()` resolves to the handler result. On failure it rejects with `DispatchError`, which carries the same `code` and `stateMayHaveChanged` fields. A handler that returns no value resolves to `undefined`, which is not a failure.

Promise-returning handlers are awaited before the Engine records history, emits `engine:action`, or notifies observers. A rejected handler is a failure and is never recorded as a successful action. Each failure emits exactly one `engine:dispatchFailed` event.

`stateMayHaveChanged` is `true` when the document changed before the failure. The Engine then invalidates undo checkpoints. Successful history is kept.

Dispatch is **not transactional**. The Engine does not roll back a handler's earlier writes. Validate before mutating, and make multi-step handlers atomic where the game needs it.

`apply()` is a protected subclass hook. It runs only inside a dispatch, and a direct call throws before the handler runs. Use `dispatch()` or `dispatchChecked()`. Handlers that run other registry actions use `context.mutate()`; see [custom actions](../action-reference/custom-actions.md).

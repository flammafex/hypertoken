# Engine

`engine/Engine.ts` is the application-facing coordinator. It resolves one canonical `IChronicle` session for supplied `Stack`, `Space`, and `Source` instances, rejects mismatched sessions, and exposes dispatch, event, networking, storage, history, compaction, fork, and merge operations.

`engine/actions.ts` contains the shared TypeScript `ActionRegistry`. Built-in handlers cover stack, space, source, agent, token, batch, game, rule, and debug operations. The Engine resolves [local handlers](../action-reference/custom-actions.md) before this registry. `registerAction()` changes the shared registry.

[`defineGame()`](../examples/custom-game.md) creates a factory for independent matches. Each match has its own Engine and `doc.game` position. Its local `game:play` handler validates a declared move and resolves the definition's rules on detached data before one `game:setState` write. While a move resolves, the handler refuses overlapping moves on that Engine and checks the original document is still current before committing.

The `doc.gameDefinition` tag identifies the compatible game ID and version. [Match reconstruction](../examples/custom-game.md#continue-a-match) checks that tag and runs `install(engine)` once on the new Engine. Snapshots carry data; the caller supplies the executable definition. `engine.isDispatching` and the attached Rule Engine's `isIdle` guard match captures between moves.

The dispatch lifecycle is:

1. Construct an immutable `Action`.
2. Take a checkpoint when the history interval requires one.
3. Invoke the registry handler and its Chronicle mutation.
4. Record the successful action and emit `engine:action`.
5. Evaluate policies and downstream rule or loop observers.

Action profiling is opt-in through `EngineOptions.profiler`; ordinary engines do not profile implicitly.

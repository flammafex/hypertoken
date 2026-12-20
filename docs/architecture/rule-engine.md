# Rule Engine

This is part of the advanced Engine API (`hypertoken-monorepo/engine`). Games written with `defineGame()` don't need it; see [what is stable](../api/contracts.md#choose-a-surface).

`new RuleEngine(engine)` automatically attaches a single rule queue to the
Engine and subscribes to `engine:action`. You don't need to call
`engine.useRuleEngine()` separately. A second Rule Engine on the same Engine
is rejected.

The queue evaluates committed actions in order. `addRule(name, condition,
sequence, { priority, once }?)` registers a condition called with
`(engine, lastAction)`. Higher priority rules are evaluated first. A sequence
can be a `Script`, an `Action`, an array of actions, or a function of the Engine.
Follow-up actions use public dispatch and can enqueue further evaluations.
Filter on `lastAction` so unrelated actions, including the rule's own follow-up
dispatches, don't retrigger it.

The queue runs one job at a time. Reentrant `engine:action` events are queued,
not dropped. Each job reads the `once` markers from the document again.
Condition, claim, and sequence failures are reported with `rule:error`. They
don't stop later queued jobs.

A `once` claim coordinates jobs on one Engine. It is not a cross-peer
exactly-once guarantee, and the queue doesn't detect causal loops.

Use `await engine.whenIdle()` (or `await match.whenIdle()`) from the host to
wait for dispatch and the attached queue, including cascades. Don't await that
boundary inside a rule callback. These rules run after commit; for consequences
that must succeed with a move, use the [game definition's `rules`](../examples/custom-game.md#how-a-move-resolves).
`match.play()` and `match.playChecked()` wait for those rules before publishing
the position.

Constructing a Rule Engine does not write the document. A successful `once`
rule claim dispatches `rule:markFired` before running the sequence, creating
`doc.rules.fired` if needed. The claim is replicated and persists even if the
sequence fails. It invalidates a [match recording](../concepts/deterministic-replay.md#boundaries)
even for a read-only sequence. Use a plain
[action observer](../api/engine-api.md#observe-committed-actions) for read-only
notifications that don't need a queue.

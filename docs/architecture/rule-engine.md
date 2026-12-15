# Rule Engine

`engine/RuleEngine.ts` observes `engine:action` events and evaluates registered rules. A rule has a name, condition, priority, optional `once` behavior, and a sequence that can be a `Script`, an action, an action array, or a function.

These observers run after commit. Use `await ruleEngine.whenIdle()` to wait for queued evaluations. For consequences that must succeed together with a move, use the [game definition's `rules`](../examples/custom-game.md#how-a-move-resolves) instead. `match.play()` and `match.playChecked()` wait for those rules before publishing the position.

Constructing a Rule Engine only subscribes to actions. Read-only observers preserve a [match recording](../concepts/deterministic-replay.md#boundaries). The first successful `rule:markFired` claim initializes `doc.rules.fired` if needed. A `once` rule therefore writes to the document even if its sequence only reads. This makes the claim visible to peers and durable across persistence.

Rules and policies should be written so their decisions are deterministic from replicated state where possible. If a rule dispatches follow-up actions, those actions return through the same asynchronous Engine dispatch path.

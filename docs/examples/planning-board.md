# Planning Board blueprint

This is a design recipe, not a shipped example. Start with the rules: which
task changes are legal, who may make them, and what each participant sees on
their menu of legal moves. A `defineGame()` definition can express those rules
over plain data.

## Rules and invariants

State the invariants before choosing fields: a task has one canonical ID, a
completed task cannot return to active without an explicit action, estimates
are non-negative, and an archive is tombstoned. Keep labels, filters, and
milestones as ordinary plain-data game state. Use [`/model`](../api/model.md)
helpers for collections; they are experimental.

## Optional advanced modeling

For a document-backed board, model tasks as immutable tokens with stable IDs,
labels, assignees, estimates, and provenance. Model columns or swimlanes as
`Space` zones and participants as agents. Use `engine.dispatch()` for all
mutations and `game:setState` for board-specific fields. These are `/engine`
APIs, so the board depends on the document backend.

## Conflicts

Concurrent moves to different columns should merge. Concurrent edits to the
same title, rank, or assignee need an intentional register, multi-value
conflict, or domain merge, not an unstated overwrite. Keep ordering and rank
rebalance bounded; document growth is a product constraint. A relay can connect
peers but does not authenticate identities. Add a server authority for
permissions, retention, audit policy, quotas, and notifications.

HyperToken is a poor fit when the product needs full project management
workflows, search/analytics infrastructure, or strict central approval rather
than mergeable edits.

# Collaborative Canvas blueprint

This is a design recipe, not a shipped example. Start with the rules: who may
add, move or delete an object, what each participant can see, and which edits
appear on their menu of legal moves. A `defineGame()` definition can express
those rules over plain data, with each participant playing through a seat's
view and menu.

## Rules and views

Define the legal edits before the data layout. Decide who owns an object, its
bounds and z-order limits, and whether a participant can edit another person's
object. Store comments, selections, and presence outside the durable position,
so they do not become part of the game state.

Keep each object as plain JSON data: a stable ID, owner, shape, bounds, and
z-order. Use [`/model`](../api/model.md) helpers for plain-data collections.
Those helpers are experimental. The Engine's immutable tokens, `Space` regions
and token maps are advanced modeling for shared-document work. Use them only
when you need that document backend, and accept that the game then depends on
`/engine`.

## Invariants

Invariants should be explicit: IDs are unique, coordinates are bounded, deleted
objects have tombstones, and derived indexes can be rebuilt. Concurrent moves
need a declared policy (for example, preserve both versions and show a
conflict, or use a deterministic register). If you pick one value
automatically, explain which edit can be lost.

## Authority and fit

Every client can author a mergeable edit in a peer model. CRDT convergence
does not make an edit legal, so the rules must still decide whether it is
accepted. A moderation or export
service may still be authoritative for permissions, quotas, and publication.
HyperToken does not make a modified client honest, and an unauthenticated relay
only routes messages. Use an authoritative service when edits must be accepted
or rejected centrally, or when large documents and abuse controls dominate.

The blueprint is appropriate for offline sketches, annotation, and
replayable collaborative spaces. It is inappropriate when pixel-level media,
strong access control, or a mature presence/graphics stack is the primary
problem.

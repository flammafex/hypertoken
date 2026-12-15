# Modeling games

## Design a position

For a turn-based game, start with the smallest [JSON position](../examples/custom-game.md#game-data)
that can answer three questions:

- **What can happen next?** Include the phase, whose turn it is and any pending
  choices. Use `status` to distinguish waiting players from a finished game.
- **Who can see it?** Keep deck order and hidden hands in the host position.
  Derive each player's [view and legal menu](../examples/custom-game.md#player-observations)
  from that position. Keep UI selections and open connections outside it.
- **What must be true after a move?** Resolve scoring, draws and forced turns
  in the move or its [rules](../concepts/rules.md). A fork or restored game
  should be able to continue without a private variable from an earlier turn.

For example, store a deck as an array of card IDs and shuffle it in setup
with `random.shuffle(ids)`. Class instances such as `Token` and `Stack`
don't belong in the position.

## Model a shared document

With the [Engine API](../api/engine-api.md), a card, piece, item, or task can be a Token
with a stable ID and metadata. Tokens are immutable; transformations create new
records and provenance (`_mergedFrom`/`_splitFrom`). Put ordered ownership in a
Stack or Source, spatial membership in Space, and lifecycle fields under a
game-specific top-level key.

An invariant must survive merge: unique identity, legal ownership, valid phase,
resource bounds, and a defined treatment of duplicate or competing actions.
Validate before mutation and use deterministic seeds for replayable randomness.
Do not assume that a CRDT merge validates game rules or creates a serial order.

Choose authority per rule. Peer-authored state is useful for mergeable play;
an authoritative Engine is appropriate for admission, ordering, moderation,
or settlement. A relay is only transport. For hidden information, keep the
full document on an [authoritative host](../networking/authoritative-server.md)
and send each client only its seat's observations and results.
